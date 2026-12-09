import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAuditEntry, listAuditEntries } from '../src/lib/api/audit';
import { revertAuditEntry } from '../src/lib/api/revert';
import { mutateOps } from '../src/lib/ops-store';
import type { FakeKV } from './helpers/fake-kv';
import { guestBookings, opsStore, patch, post, reason, resetEnv, routes } from './helpers/harness';

let kv: FakeKV;
beforeEach(() => {
  kv = resetEnv();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const updateJob = (id: string, body: Record<string, unknown>) => patch(routes.booking, `/api/v1/bookings/${id}`, { reason, ...body }, { params: { id } });

describe('audit log', () => {
  it('records who, when, what changed and why for each write', async () => {
    const res = await updateJob('job-jamie-2027', { guests: 45, next_step: 'Send quote', reason: 'Jamie emailed final numbers' });
    const entry = (await getAuditEntry(res.body.audit_id))!;
    expect(entry).toMatchObject({ actor: 'claude', keyId: 'trystan', action: 'update_booking', reason: 'Jamie emailed final numbers', status: 'applied' });
    expect(Date.parse(entry.at)).not.toBeNaN();
    expect(entry.changes).toEqual([
      expect.objectContaining({
        collection: 'jobs',
        id: 'job-jamie-2027',
        op: 'update',
        before: expect.objectContaining({ guests: 0, nextStepNote: '' }),
        after: expect.objectContaining({ guests: 45, nextStepNote: 'Send quote' }),
      }),
    ]);
    expect(Object.keys(entry.changes[0].after)).not.toContain('activity');
    expect(Object.keys(entry.changes[0].after)).not.toContain('updatedAt');
  });

  it('records creates with no "before"', async () => {
    const res = await post(routes.enquiries, '/api/v1/enquiries', { customer: { name: 'Audit Annie', email: 'annie@example.com' }, type: 'event', reason });
    const entry = (await getAuditEntry(res.body.audit_id))!;
    expect(entry.changes.map((change) => [change.collection, change.op, change.before])).toEqual([
      ['clients', 'create', null],
      ['jobs', 'create', null],
    ]);
  });

  it('writes nothing to the log when nothing changed', async () => {
    const first = await updateJob('job-jamie-2027', { guests: 5 });
    const again = await updateJob('job-jamie-2027', { guests: 5 });
    expect(first.body.audit_id).toBeTruthy();
    expect(again.body.audit_id).toBeNull();
  });

  it('lists newest first with a cursor', async () => {
    const a = await updateJob('job-jamie-2027', { guests: 1 });
    await new Promise((resolve) => setTimeout(resolve, 2));
    const b = await updateJob('job-jamie-2027', { guests: 2 });
    await new Promise((resolve) => setTimeout(resolve, 2));
    const c = await updateJob('job-jamie-2027', { guests: 3 });
    const page = await listAuditEntries({ limit: 2 });
    expect(page.entries.map((entry) => entry.id)).toEqual([c.body.audit_id, b.body.audit_id]);
    const rest = await listAuditEntries({ limit: 2, cursor: page.cursor! });
    expect(rest.entries.map((entry) => entry.id)).toEqual([a.body.audit_id]);
  });

  it('marks the entry failed when the save fails, and saves nothing', async () => {
    kv.failPuts.add('ops-v1.json');
    vi.spyOn(process, 'cwd').mockReturnValue('/nonexistent-cosy-test-root');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await updateJob('job-gravel-north-2027', { guests: 999 });
    expect(res.status).toBe(500);
    const { entries } = await listAuditEntries();
    expect(entries[0]).toMatchObject({ action: 'update_booking', status: 'failed' });
    kv.failPuts.clear();
    vi.mocked(process.cwd).mockRestore();
    expect((await opsStore(kv)).jobs.find((job) => job.id === 'job-gravel-north-2027')?.guests).not.toBe(999);
    await expect(revertAuditEntry(entries[0].id, 'Jeremie')).rejects.toMatchObject({ status: 409 });
  });
});

describe('revert', () => {
  it('restores the fields a change wrote and audits the revert', async () => {
    const res = await updateJob('job-connie-2027', { guests: 99, status: 'confirmed', site: { postcode: 'EH39 5PW' } });
    const reverted = await revertAuditEntry(res.body.audit_id, 'Jeremie');
    const job = (await opsStore(kv)).jobs.find((entry) => entry.id === 'job-connie-2027')!;
    expect(job).toMatchObject({ guests: 30, stage: 'agreement_sent', postcode: '', agreementSigned: false });
    expect(job.activity[0].text).toMatch(/Reverted a Claude change \(Jeremie\)/);
    expect(reverted.entry).toMatchObject({ revertedBy: 'Jeremie', revertEntryId: reverted.revertEntryId });
    const revertEntry = (await getAuditEntry(reverted.revertEntryId!))!;
    expect(revertEntry).toMatchObject({ actor: 'Jeremie', action: 'revert', revertOf: res.body.audit_id, keyId: null });
  });

  it('refuses to revert twice, or to revert a revert', async () => {
    const res = await updateJob('job-jamie-2027', { guests: 7 });
    const { revertEntryId } = await revertAuditEntry(res.body.audit_id, 'Jeremie');
    await expect(revertAuditEntry(res.body.audit_id, 'Trystan')).rejects.toMatchObject({ status: 409 });
    await expect(revertAuditEntry(revertEntryId!, 'Trystan')).rejects.toMatchObject({ status: 409 });
  });

  it('refuses with 409 and the conflicting fields when someone edited since', async () => {
    const res = await updateJob('job-jamie-2027', { guests: 20, next_step: 'Quote' });
    await mutateOps((store) => {
      store.jobs.find((job) => job.id === 'job-jamie-2027')!.guests = 25;
    });
    const error = await revertAuditEntry(res.body.audit_id, 'Jeremie').catch((caught) => caught);
    expect(error.status).toBe(409);
    expect(error.details).toEqual([expect.objectContaining({ id: 'job-jamie-2027', field: 'guests', expected: 20, current: 25 })]);
    const job = (await opsStore(kv)).jobs.find((entry) => entry.id === 'job-jamie-2027')!;
    expect(job).toMatchObject({ guests: 25, nextStepNote: 'Quote' });
  });

  it('reverting a created enquiry marks it lost and keeps the customer it points to', async () => {
    const res = await post(routes.enquiries, '/api/v1/enquiries', { customer: { name: 'Rev Rita', email: 'rita@example.com' }, type: 'event', reason });
    const reverted = await revertAuditEntry(res.body.audit_id, 'Jeremie');
    const store = await opsStore(kv);
    expect(store.jobs.find((job) => job.id === res.body.data.id)?.stage).toBe('lost');
    expect(store.clients.some((client) => client.id === res.body.customer_id)).toBe(true);
    expect(reverted.warnings.join(' ')).toMatch(/Kept customer/);
  });

  it('reverting a recorded job payment takes it off the job', async () => {
    const res = await post(routes.payments, '/api/v1/payments', { booking_id: 'job-gravel-north-2027', amount: 75, method: 'cash', reason });
    await revertAuditEntry(res.body.audit_id, 'Trystan');
    expect((await opsStore(kv)).payments.some((payment) => payment.id === res.body.data.id)).toBe(false);
  });

  it('reverting a guest payment restores the balance and clears the hold', async () => {
    const res = await post(routes.payments, '/api/v1/payments', { booking_id: 'CC-GUEST1', amount: 100, method: 'revolut', reason });
    await revertAuditEntry(res.body.audit_id, 'Trystan');
    const saved = guestBookings(kv).find((entry) => entry.bookingRef === 'CC-GUEST1')!;
    expect(saved.remainingBalance).toBe(300);
    expect(saved.manualPayments ?? []).toHaveLength(0);
    expect(saved.autoMailHold ?? null).toBeNull();
  });

  it('reverting a guest cancellation makes the booking active again', async () => {
    const res = await patch(routes.booking, '/api/v1/bookings/CC-GUEST1', { status: 'cancelled', reason }, { params: { id: 'CC-GUEST1' } });
    await revertAuditEntry(res.body.audit_id, 'Jeremie');
    expect(guestBookings(kv).find((entry) => entry.bookingRef === 'CC-GUEST1')?.manualStatus ?? null).toBeNull();
  });

  it('reverting an allocation removes it even after staff confirmed it', async () => {
    const res = await post(routes.allocations, '/api/v1/allocations', { booking_id: 'job-connie-2027', item_id: 'inv-tent-5m', qty: 2, reason });
    await mutateOps((store) => {
      store.allocations.find((entry) => entry.id === res.body.data.id)!.provisional = false;
    });
    await revertAuditEntry(res.body.audit_id, 'Jeremie');
    expect((await opsStore(kv)).allocations.some((entry) => entry.id === res.body.data.id)).toBe(false);
  });

  it('404s for an unknown entry', async () => {
    await expect(revertAuditEntry('1234567890123-deadbeef', 'Jeremie')).rejects.toMatchObject({ status: 404 });
  });
});

describe('POST /api/studio/audit/:id/revert', () => {
  async function revertAs(role: 'admin' | 'crew' | null, id: string, apiKey?: string) {
    vi.stubEnv('JOURNAL_SESSION_SECRET', 'test-session-secret-0123456789');
    const { createStudioToken, STUDIO_COOKIE } = await import('../src/lib/journal-auth');
    const route = await import('../src/pages/api/studio/audit/[id]/revert');
    const token = role ? createStudioToken({ email: `${role}@cosycanvasco.com`, name: role === 'admin' ? 'Jeremie' : 'Crew Carl', role }) : null;
    const headers = new Headers(apiKey ? { Authorization: `Bearer ${apiKey}` } : {});
    const response = await route.POST({
      params: { id },
      request: new Request(`https://cosycanvasco.com/api/studio/audit/${id}/revert`, { method: 'POST', headers }),
      cookies: { get: (name: string) => (name === STUDIO_COOKIE && token ? { value: token } : undefined) },
    } as never);
    return { status: response.status, body: await response.json() };
  }

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('lets an admin revert, recording their name', async () => {
    const res = await updateJob('job-jamie-2027', { guests: 9 });
    const out = await revertAs('admin', res.body.audit_id);
    expect(out.status).toBe(200);
    expect(out.body.entry.revertedBy).toBe('Jeremie');
  });

  it('refuses crew, anonymous callers and API keys', async () => {
    const res = await updateJob('job-jamie-2027', { guests: 9 });
    expect((await revertAs('crew', res.body.audit_id)).status).toBe(403);
    expect((await revertAs(null, res.body.audit_id)).status).toBe(403);
    const { WRITE_KEY } = await import('./helpers/harness');
    expect((await revertAs(null, res.body.audit_id, WRITE_KEY)).status).toBe(403);
    expect((await getAuditEntry(res.body.audit_id))?.revertedAt).toBeUndefined();
  });
});
