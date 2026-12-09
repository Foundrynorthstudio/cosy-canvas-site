import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/lib/ops-metrics';
import type { FakeKV } from './helpers/fake-kv';
import { call, get, opsStore, patch, post, reason, resetEnv, routes } from './helpers/harness';

let kv: FakeKV;
beforeEach(() => {
  kv = resetEnv();
});

const jobPatch = (body: unknown) => patch(routes.booking, '/api/v1/bookings/job-jamie-2027', body, { params: { id: 'job-jamie-2027' } });
const guestPatch = (body: unknown) => patch(routes.booking, '/api/v1/bookings/CC-GUEST1', body, { params: { id: 'CC-GUEST1' } });

describe('unknown and forbidden fields are rejected', () => {
  it.each([
    'price',
    'total',
    'pricing_rules',
    'rate_id',
    'quote_lines',
    'user',
    'role',
    'permissions',
    'settings',
    'mail_settings',
    'stripe_session_id',
    'stage',
    'id',
  ])('PATCH booking with %s → 400', async (field) => {
    const res = await jobPatch({ [field]: 'x', reason });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.error.details)).toMatch(new RegExp(field));
  });

  it('rejects unknown nested fields', async () => {
    const res = await jobPatch({ site: { venue: 'Barn', price: 1 }, reason });
    expect(res.status).toBe(400);
    const enquiry = await post(routes.enquiries, '/api/v1/enquiries', { customer: { name: 'A', is_admin: true }, type: 'event', reason });
    expect(enquiry.status).toBe(400);
  });

  it.each([
    ['enquiries', routes.enquiries, '/api/v1/enquiries', { customer: { name: 'A' }, type: 'event', reason, discount: 50 }],
    ['notes', routes.notes, '/api/v1/notes', { target: { kind: 'booking', id: 'job-jamie-2027' }, text: 'x', reason, pinned: true }],
    ['upsert', routes.customerUpsert, '/api/v1/customers/upsert', { email: 'a@example.com', name: 'A', reason, role: 'admin' }],
    ['allocations', routes.allocations, '/api/v1/allocations', { booking_id: 'job-jamie-2027', item_id: 'inv-tent-5m', qty: 1, reason, provisional: false }],
    ['payments', routes.payments, '/api/v1/payments', { booking_id: 'job-jamie-2027', amount: 10, method: 'revolut', reason, stripe_payment_intent: 'pi_x' }],
  ])('POST %s with an extra field → 400 and nothing saved', async (_name, route, path, body) => {
    const before = kv.data.get('ops-v1.json');
    const res = await post(route, path, body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_request');
    expect(kv.data.get('ops-v1.json')).toBe(before);
  });

  it('rejects unknown query parameters', async () => {
    expect((await get(routes.bookings, '/api/v1/bookings?include_cards=true')).status).toBe(400);
    expect((await get(routes.customer, '/api/v1/customers/cli-connie?expand=all', { params: { id: 'cli-connie' } })).status).toBe(400);
  });

  it('rejects bad filter values', async () => {
    expect((await get(routes.bookings, '/api/v1/bookings?status=deleted')).status).toBe(400);
    expect((await get(routes.bookings, '/api/v1/bookings?from=28/05/2027')).status).toBe(400);
    expect((await get(routes.bookings, '/api/v1/bookings?limit=500')).status).toBe(400);
    expect((await get(routes.bookings, '/api/v1/bookings?updated_since=yesterday')).status).toBe(400);
  });
});

describe('body checks', () => {
  it('requires a reason on every write', async () => {
    const res = await jobPatch({ guests: 3 });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.error.details)).toMatch(/reason/);
    expect((await jobPatch({ guests: 3, reason: ' x ' })).status).toBe(400);
  });

  it('refuses an update with nothing to change', async () => {
    expect((await jobPatch({ reason })).status).toBe(400);
  });

  it('requires JSON', async () => {
    const res = await call(routes.notes, 'POST', '/api/v1/notes', { rawBody: 'text=hi', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(res.status).toBe(400);
    const broken = await call(routes.notes, 'POST', '/api/v1/notes', { rawBody: '{"text":', headers: { 'content-type': 'application/json' } });
    expect(broken.status).toBe(400);
  });

  it('refuses bodies over 64 KB', async () => {
    const res = await post(routes.notes, '/api/v1/notes', { target: { kind: 'booking', id: 'job-jamie-2027' }, text: 'x'.repeat(70_000), reason });
    expect(res.status).toBe(413);
  });

  it('checks types, formats and ranges', async () => {
    expect((await jobPatch({ guests: -1, reason })).status).toBe(400);
    expect((await jobPatch({ guests: '20', reason })).status).toBe(400);
    expect((await jobPatch({ start_date: '2027-13-01', reason })).status).toBe(400);
    expect((await jobPatch({ start_date: '2027-06-10', end_date: '2027-06-01', reason })).status).toBe(400);
    expect((await post(routes.customerUpsert, '/api/v1/customers/upsert', { email: 'not-an-email', name: 'A', reason })).status).toBe(400);
    expect((await post(routes.enquiries, '/api/v1/enquiries', { customer: { name: 'A' }, type: 'funeral', reason })).status).toBe(400);
  });

  it('rejects an end date before the existing start date', async () => {
    const res = await patch(routes.booking, '/api/v1/bookings/job-connie-2027', { end_date: '2027-05-01', reason }, { params: { id: 'job-connie-2027' } });
    expect(res.status).toBe(400);
  });

  it('checks payment amounts, methods and dates', async () => {
    const pay = (body: Record<string, unknown>) =>
      post(routes.payments, '/api/v1/payments', { booking_id: 'job-gravel-north-2027', method: 'revolut', reason, amount: 10, ...body });
    expect((await pay({ amount: 10.005 })).status).toBe(400);
    expect((await pay({ amount: 0 })).status).toBe(400);
    expect((await pay({ amount: -5 })).status).toBe(400);
    expect((await pay({ method: 'stripe' })).status).toBe(400);
    expect((await pay({ method: 'card' })).status).toBe(400);
    expect((await pay({ paid_date: addDays(todayIso(), 1) })).status).toBe(400);
    expect((await pay({ paid_date: addDays(todayIso(), -800) })).status).toBe(400);
    expect((await pay({ amount: 10.5 })).status).toBe(201);
  });
});

describe('rules that depend on the record', () => {
  it('guest bookings reject job-only fields and payment statuses', async () => {
    expect((await guestPatch({ tents_estimate: 3, reason })).status).toBe(400);
    expect((await guestPatch({ site: { venue: 'Barn' }, reason })).status).toBe(400);
    expect((await guestPatch({ status: 'paid_in_full', reason })).status).toBe(400);
    expect((await guestPatch({ status: 'confirmed', reason })).status).toBe(400);
  });

  it('jobs reject guest-only site fields and the guest "active" status', async () => {
    expect((await jobPatch({ site: { pitch_detail: 'By the oak' }, reason })).status).toBe(400);
    expect((await jobPatch({ status: 'active', reason })).status).toBe(400);
  });

  it('kit can only be allocated to jobs, and only real items', async () => {
    expect((await post(routes.allocations, '/api/v1/allocations', { booking_id: 'CC-GUEST1', item_id: 'inv-tent-5m', qty: 1, reason })).status).toBe(400);
    expect((await post(routes.allocations, '/api/v1/allocations', { booking_id: 'job-jamie-2027', item_id: 'inv-nope', qty: 1, reason })).status).toBe(404);
  });

  it('upsert needs a name to create a new customer', async () => {
    expect((await post(routes.customerUpsert, '/api/v1/customers/upsert', { email: 'nobody@example.com', reason })).status).toBe(400);
  });

  it('unknown ids are 404 and change nothing', async () => {
    const before = JSON.stringify(await opsStore(kv));
    expect((await patch(routes.booking, '/api/v1/bookings/job-nope', { guests: 1, reason }, { params: { id: 'job-nope' } })).status).toBe(404);
    expect((await patch(routes.booking, '/api/v1/bookings/CC-NOPE', { guests: 1, reason }, { params: { id: 'CC-NOPE' } })).status).toBe(404);
    expect((await post(routes.notes, '/api/v1/notes', { target: { kind: 'customer', id: 'ghost@example.com' }, text: 'x', reason })).status).toBe(404);
    expect(JSON.stringify(await opsStore(kv))).toBe(before);
  });
});
