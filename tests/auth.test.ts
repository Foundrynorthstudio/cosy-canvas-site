import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseKeyList } from '../src/lib/api/auth';
import { env } from './helpers/cloudflare-workers';
import { get, post, READ_KEY, reason, resetEnv, routes, WRITE_KEY } from './helpers/harness';

const newEnquiry = { customer: { name: 'Auth Test' }, type: 'event', reason };

beforeEach(() => {
  resetEnv();
});

describe('bearer key auth', () => {
  it('rejects a request with no key', async () => {
    const res = await get(routes.bookings, '/api/v1/bookings', { key: null });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe('Bearer');
    expect(res.body.error.code).toBe('unauthorised');
  });

  it('rejects an unknown key and a malformed header', async () => {
    expect((await get(routes.bookings, '/api/v1/bookings', { key: 'not-a-real-key-but-long-enough-123' })).status).toBe(401);
    const res = await get(routes.bookings, '/api/v1/bookings', { key: null, headers: { Authorization: `Basic ${WRITE_KEY}` } });
    expect(res.status).toBe(401);
  });

  it('lets a read key read but not write', async () => {
    expect((await get(routes.bookings, '/api/v1/bookings', { key: READ_KEY })).status).toBe(200);
    const res = await post(routes.enquiries, '/api/v1/enquiries', newEnquiry, { key: READ_KEY });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
  });

  it('lets a write key read and write', async () => {
    expect((await get(routes.bookings, '/api/v1/bookings', { key: WRITE_KEY })).status).toBe(200);
    expect((await post(routes.enquiries, '/api/v1/enquiries', newEnquiry, { key: WRITE_KEY })).status).toBe(201);
  });

  it('reports who the key belongs to', async () => {
    expect((await get(routes.whoami, '/api/v1/whoami', { key: WRITE_KEY })).body).toEqual({ data: { key_id: 'trystan', scope: 'write' } });
    expect((await get(routes.whoami, '/api/v1/whoami', { key: READ_KEY })).body).toEqual({ data: { key_id: 'spare-read', scope: 'read' } });
  });

  it('stops accepting a key as soon as it is removed from the secret (revoke)', async () => {
    expect((await get(routes.whoami, '/api/v1/whoami', { key: WRITE_KEY })).status).toBe(200);
    env.CLAUDE_API_KEYS_WRITE = '';
    expect((await get(routes.whoami, '/api/v1/whoami', { key: WRITE_KEY })).status).toBe(401);
    expect((await get(routes.whoami, '/api/v1/whoami', { key: READ_KEY })).status).toBe(200);
  });

  it('accepts old and new keys together while rotating, then only the new one', async () => {
    const next = 'rotated_write_key_abcdefghijklmnopqrstuvwxyz';
    env.CLAUDE_API_KEYS_WRITE = `trystan:${WRITE_KEY},trystan-2:${next}`;
    expect((await get(routes.whoami, '/api/v1/whoami', { key: WRITE_KEY })).body.data.key_id).toBe('trystan');
    expect((await get(routes.whoami, '/api/v1/whoami', { key: next })).body.data.key_id).toBe('trystan-2');
    env.CLAUDE_API_KEYS_WRITE = `trystan-2:${next}`;
    expect((await get(routes.whoami, '/api/v1/whoami', { key: WRITE_KEY })).status).toBe(401);
    expect((await get(routes.whoami, '/api/v1/whoami', { key: next })).status).toBe(200);
  });

  it('ignores short secrets and entries without a key id', () => {
    expect(parseKeyList('a:short, :no-id-0123456789abcdefghijkl, bad id:0123456789abcdefghijklmnop, ok:0123456789abcdefghijklmnop')).toEqual([
      { keyId: 'ok', secret: '0123456789abcdefghijklmnop' },
    ]);
  });

  it('works for Service Binding calls from the MCP Worker, where there is no client address', async () => {
    const opts = { serviceBinding: true } as const;
    expect((await get(routes.whoami, '/api/v1/whoami', { ...opts, key: WRITE_KEY })).body).toEqual({ data: { key_id: 'trystan', scope: 'write' } });
    expect((await get(routes.bookings, '/api/v1/bookings', { ...opts, key: READ_KEY })).status).toBe(200);
    expect((await post(routes.enquiries, '/api/v1/enquiries', newEnquiry, { ...opts, key: WRITE_KEY })).status).toBe(201);
    expect((await get(routes.whoami, '/api/v1/whoami', { ...opts, key: 'not-a-real-key-but-long-enough-123' })).status).toBe(401);
    expect((await get(routes.whoami, '/api/v1/whoami', { ...opts, key: null })).status).toBe(401);
  });

  it('treats a key in both lists as read-write', async () => {
    env.CLAUDE_API_KEYS_READ = `dup:${WRITE_KEY}`;
    expect((await get(routes.whoami, '/api/v1/whoami', { key: WRITE_KEY })).body.data.scope).toBe('write');
  });
});

describe('rate limiting', () => {
  it('returns 429 with Retry-After when the read limiter refuses', async () => {
    env.API_READ_LIMITER = { limit: vi.fn(async () => ({ success: false })) };
    const res = await get(routes.bookings, '/api/v1/bookings', { key: READ_KEY });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
    expect(res.body.error.code).toBe('rate_limited');
  });

  it('limits per key, using the write limiter for writes', async () => {
    const readLimit = vi.fn(async () => ({ success: true }));
    const writeLimit = vi.fn(async () => ({ success: false }));
    env.API_READ_LIMITER = { limit: readLimit };
    env.API_WRITE_LIMITER = { limit: writeLimit };
    expect((await get(routes.bookings, '/api/v1/bookings', { key: WRITE_KEY })).status).toBe(200);
    expect(readLimit).toHaveBeenLastCalledWith({ key: 'trystan' });
    expect((await post(routes.enquiries, '/api/v1/enquiries', newEnquiry, { key: WRITE_KEY })).status).toBe(429);
    expect(writeLimit).toHaveBeenLastCalledWith({ key: 'trystan' });
  });

  it('rate limits failed logins by IP so keys cannot be guessed quickly', async () => {
    const limit = vi.fn(async () => ({ success: false }));
    env.API_READ_LIMITER = { limit };
    const res = await get(routes.bookings, '/api/v1/bookings', { key: 'guess-guess-guess-guess-guess', headers: { 'cf-connecting-ip': '198.51.100.7' } });
    expect(res.status).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: 'anon:198.51.100.7' });
  });
});
