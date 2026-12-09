import { runtimeSecret } from '../cloud-kv';
import { ApiError } from './errors';

export type ApiScope = 'read' | 'write';

export interface ApiPrincipal {
  scope: ApiScope;
  keyId: string;
}

export const READ_KEYS_SECRET = 'CLAUDE_API_KEYS_READ';
export const WRITE_KEYS_SECRET = 'CLAUDE_API_KEYS_WRITE';

interface KeyEntry {
  keyId: string;
  secret: string;
}

/** `keyId:secret,keyId2:secret2`. Entries without a key id or shorter than 24 chars are ignored. */
export function parseKeyList(raw: string): KeyEntry[] {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const colon = entry.indexOf(':');
      return colon > 0 ? { keyId: entry.slice(0, colon).trim(), secret: entry.slice(colon + 1).trim() } : null;
    })
    .filter((entry): entry is KeyEntry => Boolean(entry && /^[a-z0-9_-]{1,40}$/i.test(entry.keyId) && entry.secret.length >= 24));
}

async function digest(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

/** Compare SHA-256 digests so timing does not depend on where the strings differ or their length. */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function match(token: string, entries: KeyEntry[]): Promise<KeyEntry | null> {
  let found: KeyEntry | null = null;
  // Check every entry so the time taken does not reveal which key matched.
  for (const entry of entries) {
    if (await safeEqual(token, entry.secret)) found = found ?? entry;
  }
  return found;
}

export function bearerToken(request: Request): string {
  const header = request.headers.get('authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

export async function authenticate(request: Request): Promise<ApiPrincipal> {
  const token = bearerToken(request);
  if (!token) throw new ApiError(401, 'unauthorised', 'Missing bearer token.', undefined, { 'WWW-Authenticate': 'Bearer' });
  const [readRaw, writeRaw] = await Promise.all([runtimeSecret(READ_KEYS_SECRET), runtimeSecret(WRITE_KEYS_SECRET)]);
  const write = await match(token, parseKeyList(writeRaw));
  if (write) return { scope: 'write', keyId: write.keyId };
  const read = await match(token, parseKeyList(readRaw));
  if (read) return { scope: 'read', keyId: read.keyId };
  throw new ApiError(401, 'unauthorised', 'Invalid or revoked API key.', undefined, { 'WWW-Authenticate': 'Bearer' });
}

export function requireScope(principal: ApiPrincipal, needed: ApiScope): void {
  if (needed === 'write' && principal.scope !== 'write') {
    throw new ApiError(403, 'forbidden', 'This key is read-only.');
  }
}
