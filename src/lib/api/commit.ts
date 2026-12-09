import type { BookingRecord } from '../booking';
import { mutateBookings } from '../booking-store';
import { mutateFeatureRequests, type FeatureRequest } from '../feature-request-store';
import { mutateOps } from '../ops-store';
import type { OpsCollection, OpsStore } from '../ops-types';
import {
  clone,
  diffRecord,
  newAuditId,
  putAuditEntry,
  type AuditChange,
  type AuditCollection,
  type AuditEntry,
} from './audit';

type AnyRecord = Record<string, unknown>;

export function recordId(collection: AuditCollection, record: AnyRecord): string {
  return String(collection === 'bookings' ? record.bookingRef : record.id);
}

/** Captures before/after snapshots of every record a write touches. */
export class Recorder {
  private tracked = new Map<string, { collection: AuditCollection; id: string; before: AnyRecord; record: AnyRecord }>();
  private created: { collection: AuditCollection; record: AnyRecord }[] = [];
  private removed: { collection: AuditCollection; id: string; before: AnyRecord }[] = [];

  /** Call before mutating an existing record. */
  track(collection: AuditCollection, record: object): void {
    const rec = record as AnyRecord;
    const id = recordId(collection, rec);
    const key = `${collection}:${id}`;
    if (!this.tracked.has(key)) this.tracked.set(key, { collection, id, before: clone(rec), record: rec });
  }

  create(collection: AuditCollection, record: object): void {
    this.created.push({ collection, record: record as AnyRecord });
  }

  remove(collection: AuditCollection, record: object): void {
    const rec = record as AnyRecord;
    this.removed.push({ collection, id: recordId(collection, rec), before: clone(rec) });
  }

  changes(): AuditChange[] {
    const out: AuditChange[] = [];
    for (const { collection, record } of this.created) {
      out.push({ collection, id: recordId(collection, record), op: 'create', before: null, after: clone(record) });
    }
    for (const { collection, id, before, record } of this.tracked.values()) {
      const diff = diffRecord(before, record);
      if (diff) out.push({ collection, id, op: 'update', before: diff.before, after: diff.after });
    }
    for (const { collection, id, before } of this.removed) {
      out.push({ collection, id, op: 'remove', before, after: {} });
    }
    return out;
  }
}

export interface CommitMeta {
  actor: string;
  keyId: string | null;
  action: string;
  reason: string;
  revertOf?: string;
}

export interface WorkOutput<T> {
  result: T;
  summary: string;
  warnings?: string[];
}

export interface CommitResult<T> extends WorkOutput<T> {
  auditId: string | null;
  warnings: string[];
}

/**
 * The audit entry is written inside the store's write queue, after the in-memory change and before
 * the store is saved: if the audit write fails nothing is saved, and if the save fails the entry is
 * marked failed.
 */
async function commit<S, T>(
  mutate: <R>(work: (state: S) => Promise<R>) => Promise<R>,
  meta: CommitMeta,
  work: (state: S, rec: Recorder) => Promise<WorkOutput<T>> | WorkOutput<T>,
): Promise<CommitResult<T>> {
  let written: AuditEntry | null = null;
  try {
    return await mutate(async (state) => {
      const rec = new Recorder();
      const output = await work(state, rec);
      const changes = rec.changes();
      if (!changes.length) return { ...output, warnings: output.warnings ?? [], auditId: null };
      const entry: AuditEntry = {
        id: newAuditId(),
        at: new Date().toISOString(),
        actor: meta.actor,
        keyId: meta.keyId,
        action: meta.action,
        summary: output.summary,
        reason: meta.reason,
        changes,
        status: 'applied',
        ...(meta.revertOf ? { revertOf: meta.revertOf } : {}),
      };
      await putAuditEntry(entry);
      written = entry;
      return { ...output, warnings: output.warnings ?? [], auditId: entry.id };
    });
  } catch (error) {
    const failed = written as AuditEntry | null;
    if (failed) {
      await putAuditEntry({ ...failed, status: 'failed' }).catch((markError) =>
        console.error('[audit] could not mark entry failed', failed.id, markError),
      );
    }
    throw error;
  }
}

export function commitOps<T>(meta: CommitMeta, work: (store: OpsStore, rec: Recorder) => Promise<WorkOutput<T>> | WorkOutput<T>) {
  return commit<OpsStore, T>((fn) => mutateOps(fn), meta, work);
}

export function commitBookings<T>(
  meta: CommitMeta,
  work: (bookings: BookingRecord[], rec: Recorder) => Promise<WorkOutput<T>> | WorkOutput<T>,
) {
  return commit<BookingRecord[], T>((fn) => mutateBookings(fn), meta, work);
}

export function commitFeatureRequests<T>(
  meta: CommitMeta,
  work: (requests: FeatureRequest[], rec: Recorder) => Promise<WorkOutput<T>> | WorkOutput<T>,
) {
  return commit<FeatureRequest[], T>((fn) => mutateFeatureRequests(fn), meta, work);
}

export function isOpsCollection(collection: AuditCollection): collection is OpsCollection {
  return collection !== 'bookings' && collection !== 'featureRequests';
}
