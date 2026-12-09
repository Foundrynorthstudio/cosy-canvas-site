import {
  ASSET_STATUSES,
  CONDITIONS,
  JOB_STAGES,
  JOB_TYPES,
  MAINTENANCE_ACTIONS,
  OPS_OWNERS,
  PAYMENT_METHODS,
  PAYMENT_TYPES,
  RETURN_CHECKS,
  SITE_VISIT_CHECKS,
  SITE_VISIT_STATUSES,
  TASK_STATUSES,
  type OpsAsset,
  type OpsChecklistTemplate,
  type OpsClient,
  type OpsCollection,
  type OpsEmailTemplate,
  type OpsInventoryItem,
  type OpsJob,
  type OpsKit,
  type OpsKitAllocation,
  type OpsMaintenanceLog,
  type OpsPayment,
  type OpsQuoteLine,
  type OpsRate,
  type OpsScanEvent,
  type OpsSiteVisit,
  type OpsTask,
  type WeddingSite,
} from './ops-types';

type FieldSpec =
  | 'string'
  | 'text'
  | 'date'
  | 'number'
  | 'numberOrNull'
  | 'bool'
  | 'jobTypes'
  | { enum: readonly string[] };

const ids = (list: readonly { id: string }[]) => list.map((entry) => entry.id);
export const FLEET_KEYS = [
  '',
  'tents4',
  'tents5',
  'tents6',
  'mattresses',
  'linen',
  'pillows',
  'kitchens',
  'woodburners',
  'lounges',
  'awnings',
  'starlinks',
  'chairs',
  'firekits',
  'beachkits',
] as const;

/** Editable fields per collection. Anything not listed is ignored on write. */
export const OPS_FIELDS: Record<OpsCollection, Record<string, FieldSpec>> = {
  jobs: {
    title: 'string',
    clientId: 'string',
    type: { enum: ids(JOB_TYPES) },
    stage: { enum: ids(JOB_STAGES) },
    enquiryDate: 'date',
    setupDate: 'date',
    arrivalDate: 'date',
    departureDate: 'date',
    takedownDate: 'date',
    venue: 'string',
    postcode: 'string',
    what3words: 'string',
    milesFromBase: 'number',
    guests: 'number',
    tentsEstimate: 'number',
    deliveryFee: 'number',
    logisticsFee: 'number',
    extras: 'number',
    discountPct: 'number',
    depositPct: 'number',
    estimatedCosts: 'number',
    commissionPct: 'number',
    balanceDueOverride: 'date',
    agreementSigned: 'bool',
    agreementSignedAt: 'date',
    nextStepNote: 'string',
    source: 'string',
    sourceEmailUrl: 'string',
    poNumber: 'string',
    insuranceRequired: 'string',
    decisionMaker: 'string',
    contactOnDay: 'string',
    venueContact: 'string',
    venueRules: 'text',
    otherSuppliers: 'text',
    jobFolderUrl: 'string',
    notes: 'text',
    eventSlug: 'string',
    releaseDate: 'date',
  },
  clients: {
    name: 'string',
    organisation: 'string',
    email: 'string',
    phone: 'string',
    billingAddress: 'text',
    source: 'string',
    notes: 'text',
    marketingConsent: 'bool',
    consentDate: 'date',
    consentSource: 'string',
  },
  rates: {
    name: 'string',
    size: { enum: ['4m', '5m', '6m'] },
    level: 'string',
    pricingMode: { enum: ['per_night', 'package'] },
    firstNight: 'number',
    extraNight: 'number',
    packagePrice: 'number',
    packageNights: 'number',
    guestsPerTent: 'number',
    whatsIncluded: 'text',
    active: 'bool',
  },
  quoteLines: {
    jobId: 'string',
    rateId: 'string',
    tents: 'number',
    priceOverride: 'numberOrNull',
    note: 'string',
  },
  payments: {
    jobId: 'string',
    type: { enum: ids(PAYMENT_TYPES) },
    payer: 'string',
    payerEmail: 'string',
    amount: 'number',
    invoiceDate: 'date',
    dueDate: 'date',
    paidDate: 'date',
    method: { enum: ids(PAYMENT_METHODS) },
    notes: 'text',
    invoiceFileUrl: 'string',
  },
  siteVisits: {
    title: 'string',
    jobId: 'string',
    visitDate: 'date',
    status: { enum: ids(SITE_VISIT_STATUSES) },
    areaWidth: 'number',
    areaLength: 'number',
    groundType: 'string',
    carryDistance: 'number',
    power: 'string',
    powerDistance: 'number',
    toilets: 'string',
    phoneSignal: 'string',
    prevailingWind: 'string',
    hazards: 'text',
    cornerW3w: 'text',
    agreedOnSite: 'text',
    risks: 'text',
    photosUrl: 'string',
    sketchUrl: 'string',
    ...Object.fromEntries(SITE_VISIT_CHECKS.map((check) => [check.key, 'bool' as const])),
  },
  inventory: {
    name: 'string',
    sku: 'string',
    fleetKey: { enum: FLEET_KEYS },
    category: 'string',
    qtyOwned: 'numberOrNull',
    qtyInRepair: 'number',
    unitCost: 'number',
    location: 'string',
    condition: { enum: CONDITIONS },
    lastChecked: 'date',
    notes: 'text',
    photoUrl: 'string',
  },
  allocations: {
    jobId: 'string',
    itemId: 'string',
    qty: 'number',
    packed: 'bool',
    returned: 'bool',
    qtyDamaged: 'number',
    notes: 'string',
    provisional: 'bool',
  },
  assets: {
    skuId: 'string',
    label: 'string',
    model: 'string',
    supplier: 'string',
    purchaseDate: 'date',
    cost: 'number',
    weightKg: 'number',
    packedLcm: 'number',
    packedWcm: 'number',
    packedHcm: 'number',
    location: 'string',
    status: { enum: ids(ASSET_STATUSES) },
    conditionNotes: 'text',
    photoUrls: 'text',
    kitId: 'string',
    currentJobId: 'string',
    hireCount: 'number',
    lastReproofAt: 'date',
    statusSince: 'string',
    retiredReason: 'string',
    bagPegs: 'number',
    bagGuyLines: 'number',
    bagSmallParts: 'string',
  },
  kits: {
    name: 'string',
    location: 'string',
    status: { enum: ids(ASSET_STATUSES) },
    currentJobId: 'string',
    statusSince: 'string',
    weightKgOverride: 'number',
    packedLcmOverride: 'number',
    packedWcmOverride: 'number',
    packedHcmOverride: 'number',
    notes: 'text',
  },
  scanEvents: {
    actor: 'string',
    action: { enum: ['out', 'in', 'swap', 'status'] },
    assetId: 'string',
    kitId: 'string',
    jobId: 'string',
    swappedAssetId: 'string',
    returnCheck: { enum: ['', ...RETURN_CHECKS.map((entry) => entry.id)] },
    note: 'text',
    photoUrls: 'text',
    vehicleId: 'string',
  },
  maintenanceLogs: {
    assetId: 'string',
    at: 'string',
    action: { enum: ids(MAINTENANCE_ACTIONS) },
    who: 'string',
    photoUrls: 'text',
    cost: 'number',
    notes: 'text',
    jobId: 'string',
  },
  checklistTemplates: {
    title: 'string',
    usedFor: 'jobTypes',
    type: { enum: ['client_comms', 'internal'] },
    owner: { enum: ids(OPS_OWNERS) },
    weeksBeforeArrival: 'numberOrNull',
    daysAfterSpawn: 'number',
    order: 'number',
    emailTemplateId: 'string',
    howTo: 'text',
  },
  tasks: {
    jobId: 'string',
    title: 'string',
    owner: { enum: ids(OPS_OWNERS) },
    type: { enum: ['client_comms', 'internal'] },
    status: { enum: ids(TASK_STATUSES) },
    weeksBeforeArrival: 'numberOrNull',
    dueDateOverride: 'date',
    emailTemplateId: 'string',
    notes: 'text',
  },
  emailTemplates: {
    name: 'string',
    whenToSend: 'string',
    usedFor: 'jobTypes',
    subject: 'string',
    body: 'text',
    order: 'number',
  },
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function coerce(spec: FieldSpec, raw: unknown): unknown {
  if (spec === 'bool') return raw === true || raw === 'true' || raw === 'on' || raw === '1' || raw === 1;
  if (spec === 'number') {
    const n = Number(String(raw ?? '').replace(/[£,\s]/g, ''));
    return Number.isFinite(n) ? n : 0;
  }
  if (spec === 'numberOrNull') {
    const text = String(raw ?? '').replace(/[£,\s]/g, '');
    if (text === '') return null;
    const n = Number(text);
    return Number.isFinite(n) ? n : null;
  }
  if (spec === 'date') {
    const text = String(raw ?? '').trim();
    return ISO_DATE.test(text) ? text : '';
  }
  if (spec === 'jobTypes') {
    const list = Array.isArray(raw) ? raw : String(raw ?? '').split(',');
    const allowed = new Set(ids(JOB_TYPES));
    return [...new Set(list.map((entry) => String(entry).trim()).filter((entry) => allowed.has(entry as never)))];
  }
  if (typeof spec === 'object') {
    const text = String(raw ?? '');
    return spec.enum.includes(text) ? text : undefined;
  }
  const text = String(raw ?? '');
  return spec === 'string' ? text.trim().slice(0, 500) : text.slice(0, 20000);
}

/** Keep only known fields, coerced to their declared types. Invalid enum values are dropped. */
export function sanitizeOpsPatch(collection: OpsCollection, data: Record<string, unknown>): Record<string, unknown> {
  const spec = OPS_FIELDS[collection];
  const out: Record<string, unknown> = {};
  for (const [key, fieldSpec] of Object.entries(spec)) {
    if (!(key in data)) continue;
    const value = coerce(fieldSpec, data[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

export function sanitizeWeddingSite(data: Record<string, unknown>, base: WeddingSite | null): WeddingSite {
  const current = base ?? blankWeddingSite();
  const slug = String(data.slug ?? current.slug)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const status = String(data.status ?? current.status);
  return {
    externalUrl: String(data.externalUrl ?? current.externalUrl).trim().slice(0, 500),
    slug,
    status: status === 'linked' || status === 'published' ? status : 'draft',
    bookingsClose: coerce('date', data.bookingsClose ?? current.bookingsClose) as string,
    caps4: coerce('number', data.caps4 ?? current.caps4) as number,
    caps5: coerce('number', data.caps5 ?? current.caps5) as number,
    caps6: coerce('number', data.caps6 ?? current.caps6) as number,
    notes: String(data.notes ?? current.notes).slice(0, 5000),
  };
}

export function newOpsId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
}

const now = () => new Date().toISOString();

export function blankWeddingSite(): WeddingSite {
  return { externalUrl: '', slug: '', status: 'draft', bookingsClose: '', caps4: 0, caps5: 0, caps6: 0, notes: '' };
}

export function blankJob(partial: Partial<OpsJob> = {}): OpsJob {
  const stamp = now();
  return {
    id: newOpsId('job'),
    title: 'New job',
    clientId: '',
    type: 'event',
    stage: 'enquiry',
    enquiryDate: stamp.slice(0, 10),
    setupDate: '',
    arrivalDate: '',
    departureDate: '',
    takedownDate: '',
    venue: '',
    postcode: '',
    what3words: '',
    milesFromBase: 0,
    guests: 0,
    tentsEstimate: 0,
    deliveryFee: 0,
    logisticsFee: 0,
    extras: 0,
    discountPct: 0,
    depositPct: 50,
    estimatedCosts: 0,
    commissionPct: 0,
    balanceDueOverride: '',
    agreementSigned: false,
    agreementSignedAt: '',
    nextStepNote: '',
    source: '',
    sourceEmailUrl: '',
    poNumber: '',
    insuranceRequired: '',
    decisionMaker: '',
    contactOnDay: '',
    venueContact: '',
    venueRules: '',
    otherSuppliers: '',
    jobFolderUrl: '',
    notes: '',
    eventSlug: '',
    releaseDate: '',
    weddingSite: null,
    crmHandoffAt: '',
    activity: [],
    createdAt: stamp,
    updatedAt: stamp,
    ...partial,
  };
}

export function blankClient(partial: Partial<OpsClient> = {}): OpsClient {
  const stamp = now();
  return {
    id: newOpsId('cli'),
    name: '',
    organisation: '',
    email: '',
    phone: '',
    billingAddress: '',
    source: '',
    notes: '',
    marketingConsent: false,
    consentDate: '',
    consentSource: '',
    createdAt: stamp,
    updatedAt: stamp,
    ...partial,
  };
}

export function blankRate(partial: Partial<OpsRate> = {}): OpsRate {
  return {
    id: newOpsId('rate'),
    name: 'New rate',
    size: '5m',
    level: 'Cosy Sleep',
    pricingMode: 'per_night',
    firstNight: 0,
    extraNight: 0,
    packagePrice: 0,
    packageNights: 0,
    guestsPerTent: 2,
    whatsIncluded: '',
    active: true,
    ...partial,
  };
}

export function blankQuoteLine(partial: Partial<OpsQuoteLine> = {}): OpsQuoteLine {
  return { id: newOpsId('ql'), jobId: '', rateId: '', tents: 1, priceOverride: null, note: '', ...partial };
}

export function blankPayment(partial: Partial<OpsPayment> = {}): OpsPayment {
  const stamp = now();
  return {
    id: newOpsId('pay'),
    invoiceNo: '',
    jobId: '',
    type: 'deposit',
    payer: '',
    payerEmail: '',
    amount: 0,
    invoiceDate: '',
    dueDate: '',
    paidDate: '',
    method: '',
    notes: '',
    invoiceFileUrl: '',
    stripeCustomerId: '',
    stripeInvoiceId: '',
    hostedInvoiceUrl: '',
    stripePaymentLinkId: '',
    checkoutUrl: '',
    sentAt: '',
    lastReminderAt: '',
    createdAt: stamp,
    updatedAt: stamp,
    ...partial,
  };
}

export function blankSiteVisit(partial: Partial<OpsSiteVisit> = {}): OpsSiteVisit {
  const stamp = now();
  const checks = Object.fromEntries(SITE_VISIT_CHECKS.map((check) => [check.key, false])) as Record<
    (typeof SITE_VISIT_CHECKS)[number]['key'],
    boolean
  >;
  return {
    id: newOpsId('sv'),
    title: 'Site visit',
    jobId: '',
    visitDate: '',
    status: 'to_book',
    areaWidth: 0,
    areaLength: 0,
    groundType: '',
    carryDistance: 0,
    power: '',
    powerDistance: 0,
    toilets: '',
    phoneSignal: '',
    prevailingWind: '',
    hazards: '',
    cornerW3w: '',
    agreedOnSite: '',
    risks: '',
    photosUrl: '',
    sketchUrl: '',
    createdAt: stamp,
    updatedAt: stamp,
    ...checks,
    ...partial,
  };
}

export function blankInventoryItem(partial: Partial<OpsInventoryItem> = {}): OpsInventoryItem {
  return {
    id: newOpsId('inv'),
    name: 'New item',
    sku: '',
    fleetKey: '',
    category: 'Furnishings',
    qtyOwned: null,
    qtyInRepair: 0,
    unitCost: 0,
    location: 'Container, Falkirk',
    condition: '',
    lastChecked: '',
    notes: '',
    photoUrl: '',
    ...partial,
  };
}

export function blankAllocation(partial: Partial<OpsKitAllocation> = {}): OpsKitAllocation {
  return {
    id: newOpsId('alloc'),
    jobId: '',
    itemId: '',
    qty: 1,
    packed: false,
    returned: false,
    qtyDamaged: 0,
    notes: '',
    provisional: false,
    createdBy: '',
    ...partial,
  };
}

export function blankAsset(partial: Partial<OpsAsset> = {}): OpsAsset {
  const stamp = now();
  return {
    id: newOpsId('asset'),
    skuId: '',
    label: '',
    model: '',
    supplier: '',
    purchaseDate: '',
    cost: 0,
    weightKg: 0,
    packedLcm: 0,
    packedWcm: 0,
    packedHcm: 0,
    location: 'Container, Falkirk',
    status: 'ready',
    conditionNotes: '',
    photoUrls: '',
    kitId: '',
    currentJobId: '',
    hireCount: 0,
    lastReproofAt: '',
    statusSince: stamp,
    retiredReason: '',
    bagPegs: 0,
    bagGuyLines: 0,
    bagSmallParts: '',
    createdAt: stamp,
    updatedAt: stamp,
    ...partial,
  };
}

export function blankKit(partial: Partial<OpsKit> = {}): OpsKit {
  const stamp = now();
  return {
    id: newOpsId('kit'),
    name: 'New kit',
    location: 'Container, Falkirk',
    status: 'ready',
    currentJobId: '',
    statusSince: stamp,
    weightKgOverride: 0,
    packedLcmOverride: 0,
    packedWcmOverride: 0,
    packedHcmOverride: 0,
    notes: '',
    createdAt: stamp,
    updatedAt: stamp,
    ...partial,
  };
}

export function blankScanEvent(partial: Partial<OpsScanEvent> = {}): OpsScanEvent {
  return {
    id: newOpsId('scan'),
    at: now(),
    actor: '',
    action: 'out',
    assetId: '',
    kitId: '',
    jobId: '',
    swappedAssetId: '',
    returnCheck: '',
    note: '',
    photoUrls: '',
    vehicleId: '',
    ...partial,
  };
}

export function blankMaintenanceLog(partial: Partial<OpsMaintenanceLog> = {}): OpsMaintenanceLog {
  return {
    id: newOpsId('maint'),
    assetId: '',
    at: now(),
    action: 'inspected',
    who: '',
    photoUrls: '',
    cost: 0,
    notes: '',
    jobId: '',
    ...partial,
  };
}

export function blankChecklistTemplate(partial: Partial<OpsChecklistTemplate> = {}): OpsChecklistTemplate {
  return {
    id: newOpsId('ct'),
    title: 'New checklist step',
    usedFor: ['wedding', 'event'],
    type: 'internal',
    owner: 'jeremie',
    weeksBeforeArrival: null,
    daysAfterSpawn: 0,
    order: 99,
    emailTemplateId: '',
    howTo: '',
    ...partial,
  };
}

export function blankTask(partial: Partial<OpsTask> = {}): OpsTask {
  const stamp = now();
  return {
    id: newOpsId('task'),
    jobId: '',
    templateId: '',
    title: 'New task',
    owner: 'jeremie',
    type: 'internal',
    status: 'todo',
    weeksBeforeArrival: null,
    baseDueDate: '',
    dueDateOverride: '',
    emailTemplateId: '',
    notes: '',
    completedAt: '',
    createdAt: stamp,
    updatedAt: stamp,
    ...partial,
  };
}

export function blankEmailTemplate(partial: Partial<OpsEmailTemplate> = {}): OpsEmailTemplate {
  return {
    id: newOpsId('et'),
    name: 'New template',
    whenToSend: '',
    usedFor: ['wedding', 'event'],
    subject: '',
    body: '',
    order: 99,
    ...partial,
  };
}

export const OPS_BLANKS: Record<OpsCollection, (partial?: never) => { id: string }> = {
  jobs: blankJob as never,
  clients: blankClient as never,
  rates: blankRate as never,
  quoteLines: blankQuoteLine as never,
  payments: blankPayment as never,
  siteVisits: blankSiteVisit as never,
  inventory: blankInventoryItem as never,
  allocations: blankAllocation as never,
  assets: blankAsset as never,
  kits: blankKit as never,
  scanEvents: blankScanEvent as never,
  maintenanceLogs: blankMaintenanceLog as never,
  checklistTemplates: blankChecklistTemplate as never,
  tasks: blankTask as never,
  emailTemplates: blankEmailTemplate as never,
};
