import type { BookingRecord } from '../booking';
import type { FeatureRequest } from '../feature-request-store';
import { deleteRecord, logJobActivity, OpsError } from '../ops-store';
import type { OpsJob, OpsPayment, OpsStore } from '../ops-types';
import { clone, getAuditEntry, putAuditEntry, sameValue, type AuditChange, type AuditEntry } from './audit';
import { commitBookings, commitFeatureRequests, commitOps, isOpsCollection, recordId, type Recorder } from './commit';
import { ApiError, conflict, notFound } from './errors';

type AnyRecord = Record<string, unknown>;

export interface RevertConflict {
  collection: string;
  id: string;
  field: string;
  expected: unknown;
  current: unknown;
}

const IGNORED = new Set(['updatedAt', 'activity']);

type StoreState = OpsStore | BookingRecord[] | FeatureRequest[];

function findRecord(state: StoreState, change: AuditChange): AnyRecord | undefined {
  const list = (isOpsCollection(change.collection) ? (state as OpsStore)[change.collection] : state) as unknown as AnyRecord[];
  return list.find((record) => recordId(change.collection, record) === change.id);
}

/** Every field the change wrote must still hold the value it wrote, or someone has edited it since. */
function conflictsFor(state: StoreState, change: AuditChange): RevertConflict[] {
  const record = findRecord(state, change);
  if (!record) {
    return [{ collection: change.collection, id: change.id, field: '(record)', expected: 'present', current: 'missing' }];
  }
  // Reverting a submitted request only declines it, so later triage or comments do not block it.
  if (change.op === 'create' && change.collection === 'featureRequests') return [];
  const out: RevertConflict[] = [];
  for (const [field, expected] of Object.entries(change.after)) {
    if (IGNORED.has(field)) continue;
    // Allocations confirmed by staff after Claude pencilled them in are still safe to remove.
    if (change.op === 'create' && change.collection === 'allocations' && field === 'provisional') continue;
    const current = record[field] === undefined ? null : record[field];
    if (!sameValue(current, expected)) out.push({ collection: change.collection, id: change.id, field, expected, current });
  }
  return out;
}

function applyOpsRevert(store: OpsStore, change: AuditChange, rec: Recorder, actor: string, warnings: string[]) {
  const record = findRecord(store, change)!;
  if (change.op === 'update') {
    rec.track(change.collection, record);
    for (const [field, value] of Object.entries(change.before || {})) record[field] = clone(value);
    if ('updatedAt' in record) record.updatedAt = new Date().toISOString();
    if (change.collection === 'jobs') logJobActivity(store, change.id, `Reverted a Claude change (${actor})`);
    return;
  }
  if (change.op !== 'create') return;
  if (change.collection === 'jobs') {
    const job = record as unknown as OpsJob;
    rec.track('jobs', job);
    job.stage = 'lost';
    job.updatedAt = new Date().toISOString();
    logJobActivity(store, job.id, `Claude-created enquiry reverted by ${actor}; marked lost`);
    return;
  }
  if (change.collection === 'clients' && store.jobs.some((job) => job.clientId === change.id)) {
    warnings.push(`Kept customer ${String(record.name || change.id)} because jobs still point to it.`);
    return;
  }
  if (change.collection === 'payments') (record as unknown as OpsPayment).paidDate = '';
  rec.remove(change.collection, { ...record, ...(change.collection === 'payments' ? { paidDate: change.after.paidDate } : {}) });
  deleteRecord(store, change.collection as Parameters<typeof deleteRecord>[1], change.id);
}

function applyBookingRevert(bookings: BookingRecord[], change: AuditChange, rec: Recorder) {
  const record = findRecord(bookings, change)!;
  rec.track('bookings', record);
  for (const [field, value] of Object.entries(change.before || {})) record[field] = clone(value);
  record.updatedAt = new Date().toISOString();
}

function applyFeatureRequestRevert(requests: FeatureRequest[], change: AuditChange, rec: Recorder, actor: string) {
  const request = findRecord(requests, change) as unknown as FeatureRequest;
  rec.track('featureRequests', request);
  const now = new Date().toISOString();
  if (change.op === 'create') {
    if (request.status !== 'declined') {
      request.statusHistory = [...request.statusHistory, { at: now, by: actor, from: request.status, to: 'declined', note: 'Reverted from the audit log' }];
      request.status = 'declined';
    }
  } else {
    const target = request as unknown as AnyRecord;
    for (const [field, value] of Object.entries(change.before || {})) target[field] = clone(value);
  }
  request.updatedAt = now;
}

/**
 * Undo an audited Claude change from the Studio. Refuses with 409 if any field it touched has been
 * edited since, so a revert never silently overwrites later work. The revert is itself audited.
 */
export async function revertAuditEntry(id: string, actor: string) {
  const entry = await getAuditEntry(id);
  if (!entry) throw notFound('Audit entry');
  if (entry.revertedAt) throw conflict(`Already reverted by ${entry.revertedBy} on ${entry.revertedAt.slice(0, 10)}.`);
  if (entry.revertOf) throw conflict('This entry is itself a revert and cannot be reverted.');
  if (entry.status !== 'applied') throw conflict('This change was never saved, so there is nothing to revert.');

  const stores = new Set(
    entry.changes.map((change) => (isOpsCollection(change.collection) ? 'ops' : change.collection)),
  );
  if (stores.size > 1) throw new ApiError(500, 'internal_error', 'Mixed-store entries are not supported.');
  const opsChanges = stores.has('ops');

  const metaFor = { actor, keyId: null, action: 'revert', reason: `Revert: ${entry.summary}`, revertOf: entry.id };
  const ordered = [...entry.changes].reverse();
  let result;
  if (opsChanges) {
    result = await commitOps(metaFor, (store, rec) => {
      const conflicts = ordered.flatMap((change) => conflictsFor(store, change));
      if (conflicts.length) throw conflict('Some of these fields have changed since. Edit them by hand instead.', conflicts);
      const warnings: string[] = [];
      try {
        for (const change of ordered) applyOpsRevert(store, change, rec, actor, warnings);
      } catch (error) {
        if (error instanceof OpsError) throw new ApiError(error.status, 'conflict', error.message);
        throw error;
      }
      return { result: null, summary: `Reverted: ${entry.summary}`, warnings };
    });
  } else if (stores.has('featureRequests')) {
    result = await commitFeatureRequests(metaFor, (requests, rec) => {
      const conflicts = ordered.flatMap((change) => conflictsFor(requests, change));
      if (conflicts.length) throw conflict('Some of these fields have changed since. Edit them by hand instead.', conflicts);
      for (const change of ordered) applyFeatureRequestRevert(requests, change, rec, actor);
      return { result: null, summary: `Reverted: ${entry.summary}` };
    });
  } else {
    result = await commitBookings(metaFor, (bookings, rec) => {
      const conflicts = ordered.flatMap((change) => conflictsFor(bookings, change));
      if (conflicts.length) throw conflict('Some of these fields have changed since. Edit them by hand instead.', conflicts);
      for (const change of ordered) applyBookingRevert(bookings, change, rec);
      return { result: null, summary: `Reverted: ${entry.summary}` };
    });
  }

  const updated: AuditEntry = {
    ...entry,
    revertedAt: new Date().toISOString(),
    revertedBy: actor,
    ...(result.auditId ? { revertEntryId: result.auditId } : {}),
  };
  await putAuditEntry(updated);
  return { entry: updated, revertEntryId: result.auditId, warnings: result.warnings };
}
