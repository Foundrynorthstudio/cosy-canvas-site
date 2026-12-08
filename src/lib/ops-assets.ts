import { blankMaintenanceLog, blankScanEvent } from './ops-schema';
import { OpsError, logJobActivity } from './ops-store';
import {
  RETURN_CHECKS,
  type AssetStatus,
  type OpsAsset,
  type OpsInventoryItem,
  type OpsKit,
  type OpsMaintenanceLog,
  type OpsScanEvent,
  type OpsStore,
  type ReturnCheck,
} from './ops-types';

const REPROOF_HIRES = 12;
const REPROOF_MONTHS = 12;
const DRYING_ALERT_HOURS = 48;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00`);
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysBetween(fromIso: string, toIsoDate: string): number {
  const from = new Date(`${fromIso}T12:00:00`);
  const to = new Date(`${toIsoDate}T12:00:00`);
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}

export function photoUrlList(value: string): string[] {
  return String(value || '')
    .split(/[\n,]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function assetsForSku(store: OpsStore, skuId: string): OpsAsset[] {
  return store.assets.filter((asset) => asset.skuId === skuId);
}

/** True once any physical unit exists for this SKU — derived counts win over hand qty. */
export function skuIsSerialized(store: OpsStore, skuId: string): boolean {
  return store.assets.some((asset) => asset.skuId === skuId);
}

export function assetDisplayName(asset: OpsAsset, store: OpsStore): string {
  const sku = store.inventory.find((item) => item.id === asset.skuId);
  return asset.label || sku?.name || asset.id;
}

export function kitMembers(store: OpsStore, kitId: string): OpsAsset[] {
  return store.assets.filter((asset) => asset.kitId === kitId);
}

export function kitWeightKg(store: OpsStore, kit: OpsKit): number {
  if (kit.weightKgOverride > 0) return kit.weightKgOverride;
  return kitMembers(store, kit.id).reduce((sum, asset) => sum + (asset.weightKg || 0), 0);
}

export function kitPackedCm(store: OpsStore, kit: OpsKit): { l: number; w: number; h: number } {
  if (kit.packedLcmOverride || kit.packedWcmOverride || kit.packedHcmOverride) {
    return { l: kit.packedLcmOverride, w: kit.packedWcmOverride, h: kit.packedHcmOverride };
  }
  const members = kitMembers(store, kit.id);
  return {
    l: members.reduce((max, asset) => Math.max(max, asset.packedLcm || 0), 0),
    w: members.reduce((max, asset) => Math.max(max, asset.packedWcm || 0), 0),
    h: members.reduce((sum, asset) => sum + (asset.packedHcm || 0), 0),
  };
}

/** Owned / repair / ready counts from assets when serialized; else SKU qty fields. */
export function derivedSkuCounts(store: OpsStore, item: OpsInventoryItem): {
  owned: number | null;
  inRepair: number;
  ready: number | null;
  out: number;
  serialized: boolean;
} {
  const units = assetsForSku(store, item.id);
  if (!units.length) {
    const owned = item.qtyOwned;
    const inRepair = item.qtyInRepair || 0;
    return {
      owned,
      inRepair,
      ready: owned == null ? null : Math.max(0, owned - inRepair),
      out: 0,
      serialized: false,
    };
  }
  const owned = units.filter((asset) => asset.status !== 'retired').length;
  const inRepair = units.filter((asset) => asset.status === 'repair').length;
  const ready = units.filter((asset) => asset.status === 'ready').length;
  const out = units.filter((asset) => asset.status === 'out').length;
  return { owned, inRepair, ready, out, serialized: true };
}

/** Usable stock for buy list / capacity: Ready assets when serialized, else qtyOwned − repair. */
export function usableQtyForItem(store: OpsStore, item: OpsInventoryItem): number | null {
  const counts = derivedSkuCounts(store, item);
  return counts.ready;
}

export function setAssetStatus(asset: OpsAsset, status: AssetStatus, extras: Partial<OpsAsset> = {}): void {
  asset.status = status;
  asset.statusSince = new Date().toISOString();
  asset.updatedAt = asset.statusSince;
  Object.assign(asset, extras);
}

function setKitStatus(kit: OpsKit, status: AssetStatus, extras: Partial<OpsKit> = {}): void {
  kit.status = status;
  kit.statusSince = new Date().toISOString();
  kit.updatedAt = kit.statusSince;
  Object.assign(kit, extras);
}

function pushScan(store: OpsStore, partial: Partial<OpsScanEvent>): OpsScanEvent {
  const event = blankScanEvent(partial);
  store.scanEvents.unshift(event);
  store.scanEvents = store.scanEvents.slice(0, 5000);
  return event;
}

function pushMaintenance(store: OpsStore, partial: Partial<OpsMaintenanceLog>): OpsMaintenanceLog {
  const log = blankMaintenanceLog(partial);
  store.maintenanceLogs.unshift(log);
  store.maintenanceLogs = store.maintenanceLogs.slice(0, 5000);
  return log;
}

export type ScanOutInput = {
  actor: string;
  jobId: string;
  assetId?: string;
  kitId?: string;
  note?: string;
  vehicleId?: string;
};

export function scanOut(store: OpsStore, input: ScanOutInput): { events: OpsScanEvent[] } {
  const job = store.jobs.find((entry) => entry.id === input.jobId);
  if (!job) throw new OpsError('Pick a job to scan out to.');
  const events: OpsScanEvent[] = [];

  if (input.kitId) {
    const kit = store.kits.find((entry) => entry.id === input.kitId);
    if (!kit) throw new OpsError('Kit not found.', 404);
    if (kit.status !== 'ready') throw new OpsError(`Kit is ${kit.status}, not Ready.`);
    const members = kitMembers(store, kit.id);
    if (members.some((asset) => asset.status !== 'ready')) {
      throw new OpsError('Every item in the kit must be Ready before scanning the kit out.');
    }
    setKitStatus(kit, 'out', { currentJobId: job.id, location: 'On job' });
    for (const asset of members) {
      setAssetStatus(asset, 'out', { currentJobId: job.id, location: 'On job' });
      asset.hireCount = (asset.hireCount || 0) + 1;
      events.push(
        pushScan(store, {
          actor: input.actor,
          action: 'out',
          assetId: asset.id,
          kitId: kit.id,
          jobId: job.id,
          note: input.note || '',
          vehicleId: input.vehicleId || '',
        }),
      );
    }
    events.push(
      pushScan(store, {
        actor: input.actor,
        action: 'out',
        kitId: kit.id,
        jobId: job.id,
        note: input.note || `Kit ${kit.name} out`,
        vehicleId: input.vehicleId || '',
      }),
    );
    logJobActivity(store, job.id, `Scanned out kit ${kit.name} (${members.length} items)`);
    return { events };
  }

  const asset = store.assets.find((entry) => entry.id === input.assetId);
  if (!asset) throw new OpsError('Asset not found.', 404);
  if (asset.status !== 'ready') throw new OpsError(`Asset is ${asset.status}, not Ready.`);
  if (asset.kitId) {
    throw new OpsError('This item is in a kit. Scan the kit out, or remove it from the kit first.');
  }
  setAssetStatus(asset, 'out', { currentJobId: job.id, location: 'On job' });
  asset.hireCount = (asset.hireCount || 0) + 1;
  events.push(
    pushScan(store, {
      actor: input.actor,
      action: 'out',
      assetId: asset.id,
      jobId: job.id,
      note: input.note || '',
      vehicleId: input.vehicleId || '',
    }),
  );
  logJobActivity(store, job.id, `Scanned out ${assetDisplayName(asset, store)} (${asset.id})`);
  return { events };
}

export type ScanInInput = {
  actor: string;
  assetId?: string;
  kitId?: string;
  returnCheck: ReturnCheck;
  note?: string;
  photoUrls?: string;
  location?: string;
  retiredReason?: string;
};

function statusFromReturn(check: ReturnCheck): { status: AssetStatus; retiredReason: string } {
  const mapped = RETURN_CHECKS.find((entry) => entry.id === check);
  if (!mapped) throw new OpsError('Pick a return check.');
  return {
    status: mapped.status,
    retiredReason: check === 'beyond_repair' ? '' : '',
  };
}

export function scanIn(store: OpsStore, input: ScanInInput): { events: OpsScanEvent[] } {
  if (!input.returnCheck) throw new OpsError('Pick a return check.');
  const { status } = statusFromReturn(input.returnCheck);
  const location = input.location || 'Container, Falkirk';
  const events: OpsScanEvent[] = [];
  const note = input.note || '';
  const photos = input.photoUrls || '';

  const finishAsset = (asset: OpsAsset, kitId = '') => {
    const jobId = asset.currentJobId;
    setAssetStatus(asset, status, {
      currentJobId: '',
      location: status === 'out' ? asset.location : location,
      retiredReason: status === 'retired' ? input.retiredReason || note || 'Beyond repair' : '',
      conditionNotes: note ? `${note}${asset.conditionNotes ? `\n${asset.conditionNotes}` : ''}` : asset.conditionNotes,
      photoUrls: photos ? `${photos}${asset.photoUrls ? `\n${asset.photoUrls}` : ''}` : asset.photoUrls,
    });
    events.push(
      pushScan(store, {
        actor: input.actor,
        action: 'in',
        assetId: asset.id,
        kitId,
        jobId,
        returnCheck: input.returnCheck,
        note,
        photoUrls: photos,
      }),
    );
    if (status === 'drying' || status === 'cleaning' || status === 'repair' || status === 'ready') {
      const action =
        status === 'drying' ? 'dried' : status === 'cleaning' ? 'cleaned' : status === 'repair' ? 'repaired' : 'inspected';
      // Log intent: wet/dirty/damaged create a maintenance stub; dry_clean is an inspection.
      if (input.returnCheck !== 'dry_clean') {
        pushMaintenance(store, {
          assetId: asset.id,
          action: action === 'dried' ? 'other' : action === 'cleaned' ? 'other' : action === 'repaired' ? 'other' : 'inspected',
          who: input.actor,
          notes: `Return check: ${input.returnCheck}. ${note}`.trim(),
          photoUrls: photos,
          jobId,
          cost: 0,
        });
      }
    }
    if (jobId) {
      logJobActivity(
        store,
        jobId,
        `Scanned in ${assetDisplayName(asset, store)} (${asset.id}) · ${input.returnCheck.replace(/_/g, ' ')}`,
      );
    }
  };

  if (input.kitId) {
    const kit = store.kits.find((entry) => entry.id === input.kitId);
    if (!kit) throw new OpsError('Kit not found.', 404);
    if (kit.status !== 'out') throw new OpsError('Kit is not Out.');
    const jobId = kit.currentJobId;
    const members = kitMembers(store, kit.id);
    for (const asset of members) finishAsset(asset, kit.id);
    const worst: AssetStatus[] = ['repair', 'cleaning', 'drying', 'ready'];
    const next = worst.find((value) => members.some((asset) => asset.status === value)) || 'ready';
    setKitStatus(kit, next, { currentJobId: '', location });
    events.push(
      pushScan(store, {
        actor: input.actor,
        action: 'in',
        kitId: kit.id,
        jobId,
        returnCheck: input.returnCheck,
        note,
        photoUrls: photos,
      }),
    );
    return { events };
  }

  const asset = store.assets.find((entry) => entry.id === input.assetId);
  if (!asset) throw new OpsError('Asset not found.', 404);
  if (asset.status !== 'out') throw new OpsError('Asset is not Out.');
  finishAsset(asset, asset.kitId);
  return { events };
}

export type ScanSwapInput = {
  actor: string;
  jobId: string;
  /** Asset currently Out on the job. */
  fromAssetId: string;
  /** Ready asset to put on the job instead. */
  toAssetId: string;
  note?: string;
};

export function scanSwap(store: OpsStore, input: ScanSwapInput): { events: OpsScanEvent[] } {
  const from = store.assets.find((entry) => entry.id === input.fromAssetId);
  const to = store.assets.find((entry) => entry.id === input.toAssetId);
  if (!from || !to) throw new OpsError('Both assets are required for a swap.');
  if (from.currentJobId !== input.jobId || from.status !== 'out') {
    throw new OpsError('The item coming off must be Out on this job.');
  }
  if (to.status !== 'ready') throw new OpsError('The replacement must be Ready.');
  if (to.kitId || from.kitId) throw new OpsError('Swap individual items that are not in a kit, or swap whole kits.');

  setAssetStatus(from, 'ready', { currentJobId: '', location: 'On job' });
  setAssetStatus(to, 'out', { currentJobId: input.jobId, location: 'On job' });
  to.hireCount = (to.hireCount || 0) + 1;

  const events = [
    pushScan(store, {
      actor: input.actor,
      action: 'swap',
      assetId: to.id,
      swappedAssetId: from.id,
      jobId: input.jobId,
      note: input.note || `Swapped ${from.id} → ${to.id}`,
    }),
  ];
  logJobActivity(store, input.jobId, `Swapped ${from.id} → ${to.id}`);
  return { events };
}

export function completeMaintenance(
  store: OpsStore,
  input: {
    assetId: string;
    action: OpsMaintenanceLog['action'];
    who: string;
    cost?: number;
    notes?: string;
    photoUrls?: string;
    markReady?: boolean;
  },
): OpsMaintenanceLog {
  const asset = store.assets.find((entry) => entry.id === input.assetId);
  if (!asset) throw new OpsError('Asset not found.', 404);
  const log = pushMaintenance(store, {
    assetId: asset.id,
    action: input.action,
    who: input.who,
    cost: input.cost || 0,
    notes: input.notes || '',
    photoUrls: input.photoUrls || '',
    jobId: asset.currentJobId,
  });
  if (input.action === 'reproofed') asset.lastReproofAt = todayIso();
  if (input.markReady && asset.status !== 'out' && asset.status !== 'retired') {
    setAssetStatus(asset, 'ready');
  }
  asset.updatedAt = new Date().toISOString();
  return log;
}

export function jobAssetsOut(store: OpsStore, jobId: string): OpsAsset[] {
  return store.assets.filter((asset) => asset.currentJobId === jobId && asset.status === 'out');
}

export function jobKitsOut(store: OpsStore, jobId: string): OpsKit[] {
  return store.kits.filter((kit) => kit.currentJobId === jobId && kit.status === 'out');
}

export function missingOnJobClose(store: OpsStore, jobId: string): OpsAsset[] {
  return jobAssetsOut(store, jobId);
}

export interface AssetAlert {
  id: string;
  kind: 'drying' | 'bad_on_job' | 'reproof' | 'missing';
  title: string;
  detail: string;
  href: string;
}

export function assetAlerts(store: OpsStore): AssetAlert[] {
  const alerts: AssetAlert[] = [];
  const now = Date.now();
  const horizon = addDays(todayIso(), 7);

  for (const asset of store.assets) {
    if (asset.status === 'drying' && asset.statusSince) {
      const hours = (now - new Date(asset.statusSince).getTime()) / 3_600_000;
      if (hours >= DRYING_ALERT_HOURS) {
        alerts.push({
          id: `dry-${asset.id}`,
          kind: 'drying',
          title: `${asset.id} still drying`,
          detail: `${Math.floor(hours)} hours · ${assetDisplayName(asset, store)}`,
          href: `/studio/ops/assets/${encodeURIComponent(asset.id)}`,
        });
      }
    }

    const reproofDue =
      asset.status !== 'retired' &&
      ((asset.hireCount || 0) >= REPROOF_HIRES ||
        (asset.lastReproofAt
          ? daysBetween(asset.lastReproofAt, todayIso()) >= REPROOF_MONTHS * 30
          : Boolean(asset.purchaseDate) && daysBetween(asset.purchaseDate, todayIso()) >= REPROOF_MONTHS * 30));
    if (reproofDue) {
      alerts.push({
        id: `reproof-${asset.id}`,
        kind: 'reproof',
        title: `${asset.id} reproof due`,
        detail: `${asset.hireCount || 0} hires · last ${asset.lastReproofAt || asset.purchaseDate || 'unknown'}`,
        href: `/studio/ops/assets/${encodeURIComponent(asset.id)}`,
      });
    }
  }

  for (const job of store.jobs) {
    if (!['agreement_sent', 'confirmed'].includes(job.stage)) continue;
    const start = job.setupDate || job.arrivalDate;
    if (!start || start > horizon) continue;
    for (const asset of store.assets) {
      if (asset.currentJobId !== job.id) continue;
      if (asset.status === 'drying' || asset.status === 'cleaning' || asset.status === 'repair' || asset.status === 'out') {
        // Flag wet/damaged/not-ready units already tied to a near-term job (out is expected).
        if (asset.status === 'out') continue;
        alerts.push({
          id: `bad-${job.id}-${asset.id}`,
          kind: 'bad_on_job',
          title: `${asset.id} is ${asset.status} for ${job.title}`,
          detail: `Job starts ${start}`,
          href: `/studio/ops/jobs/${encodeURIComponent(job.id)}`,
        });
      }
    }
    if (job.stage === 'closed') {
      for (const asset of missingOnJobClose(store, job.id)) {
        alerts.push({
          id: `miss-${job.id}-${asset.id}`,
          kind: 'missing',
          title: `${asset.id} missing after close`,
          detail: job.title,
          href: `/studio/ops/jobs/${encodeURIComponent(job.id)}`,
        });
      }
    }
  }

  return alerts.slice(0, 40);
}

export interface AssetReportRow {
  asset: OpsAsset;
  name: string;
  hires: number;
  repairCost: number;
  skuName: string;
}

export function assetReportRows(store: OpsStore): AssetReportRow[] {
  return store.assets
    .map((asset) => {
      const repairCost = store.maintenanceLogs
        .filter((log) => log.assetId === asset.id && (log.action === 'repaired' || log.cost > 0))
        .reduce((sum, log) => sum + (log.cost || 0), 0);
      const sku = store.inventory.find((item) => item.id === asset.skuId);
      return {
        asset,
        name: assetDisplayName(asset, store),
        hires: asset.hireCount || 0,
        repairCost,
        skuName: sku?.name || asset.skuId,
      };
    })
    .sort((a, b) => b.hires - a.hires || a.asset.id.localeCompare(b.asset.id));
}

export function qrImageUrl(absolutePageUrl: string, size = 180): string {
  return `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&data=${encodeURIComponent(absolutePageUrl)}`;
}
