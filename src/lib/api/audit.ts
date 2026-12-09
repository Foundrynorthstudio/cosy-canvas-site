import { getKv, readTextKey, writeTextKey } from '../cloud-kv';
import type { OpsCollection } from '../ops-types';

/** Fields that change on every save; leaving them out keeps diffs meaningful and reverts from rewinding history. */
const IGNORED_FIELDS = new Set(['updatedAt', 'activity']);

export type AuditCollection = OpsCollection | 'bookings' | 'featureRequests';

export interface AuditChange {
  collection: AuditCollection;
  id: string;
  /** `remove` only appears on Studio reverts of records Claude created; the API never removes. */
  op: 'create' | 'update' | 'remove';
  /** Changed fields before the write (null for creates, the full record for removes). */
  before: Record<string, unknown> | null;
  /** Changed fields after the write (the full record for creates, empty for removes). */
  after: Record<string, unknown>;
}

export interface AuditEntry {
  id: string;
  at: string;
  /** `claude` for API writes, or the Studio user's name for reverts. */
  actor: string;
  keyId: string | null;
  action: string;
  summary: string;
  reason: string;
  changes: AuditChange[];
  status: 'applied' | 'failed';
  revertedAt?: string;
  revertedBy?: string;
  revertEntryId?: string;
  revertOf?: string;
}

const PREFIX = 'audit/';
const LOCAL_INDEX = 'audit/index.json';
const MAX_TS = 9_999_999_999_999;

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function sameValue(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

export function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

/** Changed top-level fields between two snapshots of a record. */
export function diffRecord(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const key of keys) {
    if (IGNORED_FIELDS.has(key)) continue;
    if (!sameValue(before[key], after[key])) {
      b[key] = before[key] === undefined ? null : clone(before[key]);
      a[key] = after[key] === undefined ? null : clone(after[key]);
    }
  }
  return Object.keys(a).length ? { before: b, after: a } : null;
}

/** Newest-first ids: KV lists keys in lexical order. */
export function newAuditId(now = Date.now()): string {
  const inverted = String(MAX_TS - now).padStart(13, '0');
  return `${inverted}-${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
}

export async function putAuditEntry(entry: AuditEntry): Promise<void> {
  const kv = await getKv();
  const raw = JSON.stringify(entry);
  if (kv) {
    await kv.put(`${PREFIX}${entry.id}`, raw);
    return;
  }
  if (!(await writeTextKey(`${PREFIX}${entry.id}`, raw))) throw new Error('Could not write audit entry.');
  const index = JSON.parse((await readTextKey(LOCAL_INDEX)) || '[]') as string[];
  if (!index.includes(entry.id)) {
    index.push(entry.id);
    index.sort();
    await writeTextKey(LOCAL_INDEX, JSON.stringify(index));
  }
}

export async function getAuditEntry(id: string): Promise<AuditEntry | null> {
  if (!/^\d{13}-[a-f0-9]{8}$/.test(id)) return null;
  const kv = await getKv();
  const raw = kv ? ((await kv.get(`${PREFIX}${id}`, 'text')) as string | null) : await readTextKey(`${PREFIX}${id}`);
  return raw ? (JSON.parse(raw) as AuditEntry) : null;
}

export async function listAuditEntries(options: { cursor?: string; limit?: number } = {}): Promise<{
  entries: AuditEntry[];
  cursor: string | null;
}> {
  const limit = Math.min(options.limit ?? 50, 200);
  const kv = await getKv();
  let ids: string[];
  let cursor: string | null = null;
  if (kv?.list) {
    const page = await kv.list({ prefix: PREFIX, cursor: options.cursor || undefined, limit });
    ids = page.keys.map((key) => key.name.slice(PREFIX.length)).filter((id) => id !== 'index.json');
    cursor = page.list_complete ? null : page.cursor || null;
  } else {
    const index = JSON.parse((await readTextKey(LOCAL_INDEX)) || '[]') as string[];
    const offset = Number(options.cursor) || 0;
    ids = index.slice(offset, offset + limit);
    cursor = offset + limit < index.length ? String(offset + limit) : null;
  }
  const entries = (await Promise.all(ids.map(getAuditEntry))).filter((entry): entry is AuditEntry => Boolean(entry));
  return { entries, cursor };
}
