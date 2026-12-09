import { badRequest } from './errors';

export const DEFAULT_LIMIT = 50;

export interface Page<T> {
  data: T[];
  next_cursor: string | null;
  total: number;
}

function encodeCursor(offset: number): string {
  return btoa(`o:${offset}`).replace(/=+$/, '');
}

function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  try {
    const match = atob(cursor).match(/^o:(\d{1,7})$/);
    if (match) return Number(match[1]);
  } catch {
    /* fall through */
  }
  throw badRequest('Invalid cursor.');
}

/** Offset pagination over an already sorted list. */
export function paginate<T>(items: T[], query: { limit?: number; cursor?: string }): Page<T> {
  const limit = query.limit ?? DEFAULT_LIMIT;
  const offset = decodeCursor(query.cursor);
  const data = items.slice(offset, offset + limit);
  const next = offset + limit < items.length ? encodeCursor(offset + limit) : null;
  return { data, next_cursor: next, total: items.length };
}

/** True when [start, end] overlaps the optional [from, to] filter. Blank dates never match a range. */
export function overlapsRange(start: string, end: string, from?: string, to?: string): boolean {
  if (!from && !to) return true;
  if (!start && !end) return false;
  const s = start || end;
  const e = end && end >= s ? end : s;
  if (from && e < from) return false;
  if (to && s > to) return false;
  return true;
}

export function updatedSince(updatedAt: string | undefined, since?: string): boolean {
  if (!since) return true;
  if (!updatedAt) return false;
  return new Date(updatedAt).getTime() >= new Date(since).getTime();
}

export function inList<T extends string>(value: T | string, list?: string[]): boolean {
  return !list || list.length === 0 || list.includes(value);
}

/** Normalise stored timestamps to full ISO 8601; dates stay as YYYY-MM-DD. */
export function isoTimestamp(value: string | undefined | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function isoDateOrNull(value: string | undefined | null): string | null {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}
