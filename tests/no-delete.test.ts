import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { FakeKV } from './helpers/fake-kv';
import { call, get, guestBookings, opsStore, patch, post, recordCounts, reason, resetEnv, routes } from './helpers/harness';

const V1_DIR = join(process.cwd(), 'src/pages/api/v1');

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? routeFiles(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : [],
  );
}

let kv: FakeKV;
beforeEach(() => {
  kv = resetEnv();
});

describe('no DELETE routes anywhere in /api/v1', () => {
  const files = routeFiles(V1_DIR);

  it('finds the route files', () => {
    expect(files.length).toBeGreaterThanOrEqual(11);
  });

  it.each(files.map((file) => [relative(V1_DIR, file), file]))('%s exports no DELETE or PUT and has a 405 catch-all', (_name, file) => {
    const source = readFileSync(file, 'utf8');
    expect(source).not.toMatch(/export\s+(const|async\s+function|function)\s+(DELETE|PUT)\b/);
    expect(source).toMatch(/export const ALL = methodNotAllowed;/);
  });

  it.each(Object.entries(routes))('%s answers DELETE with 405 and points to status changes', async (_name, route) => {
    expect((route as Record<string, unknown>).DELETE).toBeUndefined();
    const res = await call(route as Record<string, unknown>, 'DELETE', '/api/v1/anything');
    expect(res.status).toBe(405);
    expect(res.body.error.message).toMatch(/Cancel by changing status/);
  });

  it('answers PUT with 405 too', async () => {
    const res = await call(routes.booking, 'PUT', '/api/v1/bookings/job-jamie-2027', { body: { reason } });
    expect(res.status).toBe(405);
  });
});

describe('cancel is a status change, never a delete', () => {
  it('cancelling a job marks it lost and keeps it', async () => {
    const before = await recordCounts(kv);
    const res = await patch(routes.booking, '/api/v1/bookings/job-connie-2027', { status: 'cancelled', reason }, { params: { id: 'job-connie-2027' } });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('lost');
    const store = await opsStore(kv);
    expect(store.jobs.find((job) => job.id === 'job-connie-2027')?.stage).toBe('lost');
    expect(await recordCounts(kv)).toEqual(before);
    const listed = await get(routes.bookings, '/api/v1/bookings?status=lost');
    expect(listed.body.data.map((row: { id: string }) => row.id)).toContain('job-connie-2027');
  });

  it('cancelling a guest booking keeps the booking and its payment history', async () => {
    const res = await patch(routes.booking, '/api/v1/bookings/CC-GUEST2', { status: 'cancelled', reason }, { params: { id: 'CC-GUEST2' } });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('cancelled');
    const saved = guestBookings(kv).find((entry) => entry.bookingRef === 'CC-GUEST2')!;
    expect(saved.manualStatus).toBe('cancelled');
    expect(saved.totalPaidToday).toBe(400);
    expect(saved.stripePaymentIntentId).toBe('pi_test_123');
    expect(guestBookings(kv)).toHaveLength(2);
    expect(res.body.warnings.join(' ')).toMatch(/No refund or Stripe change/);
  });

  it('a guest booking can be un-cancelled by setting it active again', async () => {
    await patch(routes.booking, '/api/v1/bookings/CC-GUEST1', { status: 'cancelled', reason }, { params: { id: 'CC-GUEST1' } });
    const res = await patch(routes.booking, '/api/v1/bookings/CC-GUEST1', { status: 'active', reason }, { params: { id: 'CC-GUEST1' } });
    expect(res.body.data.status).not.toBe('cancelled');
  });
});

describe('no write removes or overwrites history', () => {
  it('no record count ever goes down across every write endpoint', async () => {
    const start = await recordCounts(kv);
    const steps = [
      () => post(routes.enquiries, '/api/v1/enquiries', { customer: { name: 'Nina New', email: 'nina@example.com' }, type: 'wedding', reason }),
      () => patch(routes.booking, '/api/v1/bookings/job-jamie-2027', { guests: 40, next_step: 'Send quote', reason }, { params: { id: 'job-jamie-2027' } }),
      () => patch(routes.booking, '/api/v1/bookings/CC-GUEST1', { start_date: '2027-06-05', end_date: '2027-06-07', reason }, { params: { id: 'CC-GUEST1' } }),
      () => post(routes.notes, '/api/v1/notes', { target: { kind: 'booking', id: 'job-jamie-2027' }, text: 'Called back', reason }),
      () => post(routes.notes, '/api/v1/notes', { target: { kind: 'booking', id: 'CC-GUEST1' }, text: 'Wants late check-in', reason }),
      () => post(routes.customerUpsert, '/api/v1/customers/upsert', { email: 'connie.dale@live.co.uk', phone: '+447000000001', reason }),
      () => post(routes.allocations, '/api/v1/allocations', { booking_id: 'job-gravel-north-2027', item_id: 'inv-tent-5m', qty: 1, reason }),
      () => post(routes.payments, '/api/v1/payments', { booking_id: 'job-gravel-north-2027', amount: 100, method: 'revolut', reason }),
      () => post(routes.payments, '/api/v1/payments', { booking_id: 'CC-GUEST1', amount: 50, method: 'bank_transfer', reason }),
      () => patch(routes.booking, '/api/v1/bookings/job-charlotte-2027', { status: 'cancelled', reason }, { params: { id: 'job-charlotte-2027' } }),
    ];
    let previous = start;
    for (const step of steps) {
      const res = await step();
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
      const now = await recordCounts(kv);
      for (const [collection, count] of Object.entries(previous)) expect(now[collection], collection).toBeGreaterThanOrEqual(count);
      previous = now;
    }
  });

  it('notes are appended, never replacing earlier notes', async () => {
    const store = await opsStore(kv);
    const original = store.clients.find((client) => client.id === 'cli-connie')!.notes;
    await post(routes.notes, '/api/v1/notes', { target: { kind: 'customer', id: 'cli-connie' }, text: 'First note', reason });
    await post(routes.notes, '/api/v1/notes', { target: { kind: 'customer', id: 'cli-connie' }, text: 'Second note', reason });
    const notes = (await opsStore(kv)).clients.find((client) => client.id === 'cli-connie')!.notes;
    expect(notes.startsWith(original)).toBe(true);
    expect(notes).toMatch(/Claude\] First note\n.*Claude\] Second note$/);
  });

  it('job activity history only grows', async () => {
    const before = (await opsStore(kv)).jobs.find((job) => job.id === 'job-jamie-2027')!.activity.length;
    await patch(routes.booking, '/api/v1/bookings/job-jamie-2027', { guests: 12, reason }, { params: { id: 'job-jamie-2027' } });
    const after = (await opsStore(kv)).jobs.find((job) => job.id === 'job-jamie-2027')!.activity;
    expect(after.length).toBe(before + 1);
    expect(after[0].text).toMatch(/Updated by Claude/);
  });
});
