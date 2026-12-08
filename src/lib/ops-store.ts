import { getKv, readJsonStore, STORE_KEYS, writeJsonStore } from './cloud-kv';
import { OPS_BLANKS, sanitizeOpsPatch, sanitizeWeddingSite } from './ops-schema';
import { buildOpsSeed } from './ops-seed';
import { JOB_STAGES, type OpsCollection, type OpsJob, type OpsPayment, type OpsStore, type OpsTask } from './ops-types';

/**
 * All Ops collections live in one KV document so a change that touches a job and its payments/tasks
 * is a single write, and cross-links can't drift.
 */

const COLLECTIONS: OpsCollection[] = [
  'jobs',
  'clients',
  'rates',
  'quoteLines',
  'payments',
  'siteVisits',
  'inventory',
  'allocations',
  'assets',
  'kits',
  'scanEvents',
  'maintenanceLogs',
  'checklistTemplates',
  'tasks',
  'emailTemplates',
];

let writeChain: Promise<void> = Promise.resolve();

/** Back-fill fields added after a record was saved, so older records always match the current types. */
function normalize(raw: Partial<OpsStore>): OpsStore {
  const store = {
    version: 1,
    seededAt: raw.seededAt || new Date().toISOString(),
    nextInvoiceNumber: Number(raw.nextInvoiceNumber) || 1,
  } as OpsStore;
  for (const collection of COLLECTIONS) {
    const list = Array.isArray(raw[collection]) ? (raw[collection] as { id: string }[]) : [];
    const blank = OPS_BLANKS[collection];
    (store as unknown as Record<string, unknown>)[collection] = list.map((record) => {
      const defaults = blank() as Record<string, unknown>;
      return { ...defaults, ...record, id: record.id || defaults.id };
    });
  }
  return store;
}

async function readRaw(): Promise<Partial<OpsStore> | null> {
  const namespace = await getKv();
  // Read KV directly: a failed read must throw, not look like an empty store and trigger a re-seed.
  if (namespace) return (await namespace.get(STORE_KEYS.ops.kv, 'json')) as Partial<OpsStore> | null;
  return readJsonStore<Partial<OpsStore>>('ops');
}

async function load(): Promise<OpsStore> {
  const data = await readRaw();
  if (data && typeof data === 'object' && Array.isArray(data.jobs)) return normalize(data);
  if (data) throw new Error('Ops data is malformed; refusing to overwrite it.');
  const seeded = buildOpsSeed();
  await writeJsonStore('ops', seeded);
  return seeded;
}

function enqueueWrite<T>(work: () => Promise<T>): Promise<T> {
  const run = writeChain.then(work, work);
  writeChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function getOpsStore(): Promise<OpsStore> {
  return load();
}

/** Read-modify-write under the write queue. `work` mutates the store in place and returns a result. */
export async function mutateOps<T>(work: (store: OpsStore) => T | Promise<T>): Promise<T> {
  return enqueueWrite(async () => {
    const store = await load();
    const result = await work(store);
    const ok = await writeJsonStore('ops', store);
    if (!ok) throw new Error('Could not save Ops data.');
    return result;
  });
}

export function nextInvoiceNo(store: OpsStore): string {
  const used = new Set(store.payments.map((payment) => payment.invoiceNo));
  let n = store.nextInvoiceNumber;
  while (used.has(`OPS-${n}`)) n += 1;
  store.nextInvoiceNumber = n + 1;
  return `OPS-${n}`;
}

export function logJobActivity(store: OpsStore, jobId: string, text: string): void {
  const job = store.jobs.find((entry) => entry.id === jobId);
  if (!job) return;
  job.activity = [{ at: new Date().toISOString(), text }, ...(job.activity || [])].slice(0, 200);
}

export { COLLECTIONS as OPS_COLLECTIONS };

export function isOpsCollection(value: string): value is OpsCollection {
  return (COLLECTIONS as string[]).includes(value);
}

export class OpsError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

type AnyRecord = { id: string } & Record<string, unknown>;

function list(store: OpsStore, collection: OpsCollection): AnyRecord[] {
  return store[collection] as unknown as AnyRecord[];
}

function touch(record: AnyRecord) {
  if ('updatedAt' in record) record.updatedAt = new Date().toISOString();
}

/** Fields Stripe already holds; changing them locally would make the ledger disagree with the invoice. */
const STRIPE_LOCKED_FIELDS = ['amount', 'type', 'payerEmail', 'jobId'];

function applyPatch(collection: OpsCollection, record: AnyRecord, data: Record<string, unknown>) {
  const patch = sanitizeOpsPatch(collection, data);
  if (collection === 'payments' && (record.stripeInvoiceId || record.stripePaymentLinkId)) {
    for (const key of STRIPE_LOCKED_FIELDS) delete patch[key];
  }
  Object.assign(record, patch);
  if (collection === 'jobs' && data.weddingSite !== undefined) {
    const job = record as unknown as OpsJob;
    job.weddingSite =
      data.weddingSite === null ? null : sanitizeWeddingSite(data.weddingSite as Record<string, unknown>, job.weddingSite);
  }
  if (collection === 'tasks') {
    const task = record as unknown as OpsTask;
    task.completedAt = task.status === 'done' ? task.completedAt || new Date().toISOString() : '';
  }
  touch(record);
}

function assertLinks(store: OpsStore, collection: OpsCollection, record: AnyRecord) {
  const jobId = record.jobId as string | undefined;
  const needsJob: OpsCollection[] = ['quoteLines', 'payments', 'allocations'];
  if (jobId !== undefined && (jobId || needsJob.includes(collection)) && !store.jobs.some((job) => job.id === jobId)) {
    throw new OpsError('That job no longer exists.');
  }
  if (collection === 'quoteLines' && !store.rates.some((rate) => rate.id === record.rateId)) {
    throw new OpsError('Pick a rate for this quote line.');
  }
  if (collection === 'allocations' && !store.inventory.some((item) => item.id === record.itemId)) {
    throw new OpsError('Pick an inventory item for this allocation.');
  }
  if (collection === 'assets') {
    if (!store.inventory.some((item) => item.id === record.skuId)) {
      throw new OpsError('Pick a SKU for this asset.');
    }
    if (record.kitId && !store.kits.some((kit) => kit.id === record.kitId)) {
      throw new OpsError('That kit no longer exists.');
    }
  }
  if (collection === 'maintenanceLogs' && !store.assets.some((asset) => asset.id === record.assetId)) {
    throw new OpsError('Pick an asset for this maintenance log.');
  }
  if (collection === 'jobs' && record.clientId && !store.clients.some((client) => client.id === record.clientId)) {
    throw new OpsError('That client no longer exists.');
  }
}

export function createRecord(store: OpsStore, collection: OpsCollection, data: Record<string, unknown>): AnyRecord {
  const record = OPS_BLANKS[collection]() as AnyRecord;
  // Assets/kits may use human IDs (CC-T5-001). Reject collisions.
  if ((collection === 'assets' || collection === 'kits') && typeof data.id === 'string' && data.id.trim()) {
    const customId = data.id.trim().toUpperCase().replace(/[^A-Z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    if (!customId) throw new OpsError('That ID is not valid.');
    if (list(store, collection).some((entry) => entry.id === customId)) {
      throw new OpsError('That ID is already in use.');
    }
    record.id = customId;
  }
  applyPatch(collection, record, data);
  if (collection === 'payments') (record as unknown as OpsPayment).invoiceNo = nextInvoiceNo(store);
  assertLinks(store, collection, record);
  list(store, collection).push(record);
  if (record.jobId && collection !== 'jobs') {
    logJobActivity(store, record.jobId as string, `Added ${COLLECTION_NOUN[collection]}${describe(record)}`);
  }
  if (collection === 'jobs') logJobActivity(store, record.id, 'Job created');
  return record;
}

export function updateRecord(
  store: OpsStore,
  collection: OpsCollection,
  id: string,
  data: Record<string, unknown>,
): AnyRecord {
  const record = list(store, collection).find((entry) => entry.id === id);
  if (!record) throw new OpsError('Not found.', 404);
  const before = collection === 'jobs' ? (record.stage as string) : '';
  applyPatch(collection, record, data);
  assertLinks(store, collection, record);
  if (collection === 'jobs' && before !== record.stage) {
    const label = JOB_STAGES.find((stage) => stage.id === record.stage)?.label ?? String(record.stage);
    logJobActivity(store, id, `Stage → ${label}`);
  }
  return record;
}

export function deleteRecord(store: OpsStore, collection: OpsCollection, id: string): void {
  const records = list(store, collection);
  const index = records.findIndex((entry) => entry.id === id);
  if (index === -1) throw new OpsError('Not found.', 404);
  const record = records[index];

  if (collection === 'clients' && store.jobs.some((job) => job.clientId === id)) {
    throw new OpsError('This client has jobs. Reassign or delete those jobs first.', 409);
  }
  if (collection === 'rates' && store.quoteLines.some((line) => line.rateId === id)) {
    throw new OpsError('This rate is used on a quote. Untick "active" instead of deleting.', 409);
  }
  if (collection === 'payments') {
    const payment = record as unknown as OpsPayment;
    if (payment.paidDate) throw new OpsError('This payment is marked paid. Clear the paid date first.', 409);
    if (payment.stripeInvoiceId || payment.stripePaymentLinkId) {
      throw new OpsError('Cancel the Stripe invoice or link from the payment first.', 409);
    }
  }
  if (collection === 'jobs') {
    const payments = store.payments.filter((payment) => payment.jobId === id);
    if (payments.some((payment) => payment.paidDate || payment.stripeInvoiceId || payment.stripePaymentLinkId)) {
      throw new OpsError('This job has paid or Stripe-linked payments. Mark it lost instead.', 409);
    }
    store.quoteLines = store.quoteLines.filter((line) => line.jobId !== id);
    store.payments = store.payments.filter((payment) => payment.jobId !== id);
    store.allocations = store.allocations.filter((allocation) => allocation.jobId !== id);
    store.tasks = store.tasks.filter((task) => task.jobId !== id);
    for (const visit of store.siteVisits) if (visit.jobId === id) visit.jobId = '';
    for (const asset of store.assets) {
      if (asset.currentJobId === id) {
        asset.currentJobId = '';
        if (asset.status === 'out') {
          asset.status = 'ready';
          asset.statusSince = new Date().toISOString();
        }
      }
    }
    for (const kit of store.kits) {
      if (kit.currentJobId === id) {
        kit.currentJobId = '';
        if (kit.status === 'out') {
          kit.status = 'ready';
          kit.statusSince = new Date().toISOString();
        }
      }
    }
  }
  if (collection === 'inventory') {
    if (store.assets.some((asset) => asset.skuId === id)) {
      throw new OpsError('This SKU still has serialized assets. Retire or reassign them first.', 409);
    }
    store.allocations = store.allocations.filter((allocation) => allocation.itemId !== id);
  }
  if (collection === 'assets') {
    const asset = record as unknown as import('./ops-types').OpsAsset;
    if (asset.status === 'out') throw new OpsError('Scan this asset back in before deleting it.', 409);
    store.maintenanceLogs = store.maintenanceLogs.filter((log) => log.assetId !== id);
  }
  if (collection === 'kits') {
    for (const asset of store.assets) if (asset.kitId === id) asset.kitId = '';
  }
  if (collection === 'emailTemplates') {
    for (const template of store.checklistTemplates) if (template.emailTemplateId === id) template.emailTemplateId = '';
    for (const task of store.tasks) if (task.emailTemplateId === id) task.emailTemplateId = '';
  }

  list(store, collection).splice(list(store, collection).indexOf(record), 1);
  if (record.jobId && collection !== 'jobs') {
    logJobActivity(store, record.jobId as string, `Removed ${COLLECTION_NOUN[collection]}${describe(record)}`);
  }
}

const COLLECTION_NOUN: Record<OpsCollection, string> = {
  jobs: 'job',
  clients: 'client',
  rates: 'rate',
  quoteLines: 'quote line',
  payments: 'payment',
  siteVisits: 'site visit',
  inventory: 'item',
  allocations: 'kit allocation',
  assets: 'asset',
  kits: 'kit',
  scanEvents: 'scan',
  maintenanceLogs: 'maintenance log',
  checklistTemplates: 'checklist step',
  tasks: 'task',
  emailTemplates: 'template',
};

function describe(record: AnyRecord): string {
  const label = (record.invoiceNo || record.title || record.name || '') as string;
  return label ? `: ${label}` : '';
}
