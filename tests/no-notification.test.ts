import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendHtmlEmail } from '../src/lib/email';
import { sendMetaCapiPurchase } from '../src/lib/meta-capi';
import { OutboundBlockedError, runAsSource } from '../src/lib/outbound-guard';
import { getStripe, getStripeAsync } from '../src/lib/stripe-client';
import { addDays, todayIso } from '../src/lib/ops-metrics';
import type { FakeKV } from './helpers/fake-kv';
import { guestBookings, makeGuestBooking, patch, post, reason, resetEnv, routes } from './helpers/harness';

vi.mock('../src/lib/email', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/email')>();
  return { ...actual, sendHtmlEmail: vi.fn(actual.sendHtmlEmail), sendAdminNewBookingAlert: vi.fn(actual.sendAdminNewBookingAlert) };
});
vi.mock('../src/lib/stripe-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/stripe-client')>();
  return { ...actual, getStripe: vi.fn(actual.getStripe), getStripeAsync: vi.fn(actual.getStripeAsync) };
});
vi.mock('../src/lib/meta-capi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/meta-capi')>();
  return { ...actual, sendMetaCapiPurchase: vi.fn(actual.sendMetaCapiPurchase) };
});

const outbound = [sendHtmlEmail, getStripe, getStripeAsync, sendMetaCapiPurchase] as unknown as ReturnType<typeof vi.fn>[];

let kv: FakeKV;
let fetchSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  kv = resetEnv();
  for (const spy of outbound) spy.mockClear();
  fetchSpy = vi.spyOn(globalThis, 'fetch');
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function expectNothingSent() {
  for (const spy of outbound) expect(spy).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
}

describe('API writes never contact anyone', () => {
  it.each([
    ['create_enquiry', () => post(routes.enquiries, '/api/v1/enquiries', { customer: { name: 'Quiet Quinn', email: 'quinn@example.com' }, type: 'wedding', reason })],
    ['update job status to confirmed', () => patch(routes.booking, '/api/v1/bookings/job-connie-2027', { status: 'confirmed', reason }, { params: { id: 'job-connie-2027' } })],
    ['cancel a job', () => patch(routes.booking, '/api/v1/bookings/job-charlotte-2027', { status: 'cancelled', reason }, { params: { id: 'job-charlotte-2027' } })],
    ['cancel a guest booking', () => patch(routes.booking, '/api/v1/bookings/CC-GUEST2', { status: 'cancelled', reason }, { params: { id: 'CC-GUEST2' } })],
    ['move guest booking dates', () => patch(routes.booking, '/api/v1/bookings/CC-GUEST1', { start_date: '2027-06-10', end_date: '2027-06-12', reason }, { params: { id: 'CC-GUEST1' } })],
    ['add a note', () => post(routes.notes, '/api/v1/notes', { target: { kind: 'booking', id: 'CC-GUEST1' }, text: 'Hi', reason })],
    ['upsert a customer', () => post(routes.customerUpsert, '/api/v1/customers/upsert', { email: 'new@example.com', name: 'New Person', reason })],
    ['allocate kit', () => post(routes.allocations, '/api/v1/allocations', { booking_id: 'job-connie-2027', item_id: 'inv-tent-5m', qty: 2, reason })],
    ['record a job payment', () => post(routes.payments, '/api/v1/payments', { booking_id: 'job-gravel-north-2027', amount: 500, method: 'revolut', reason })],
    ['record a guest payment that clears the balance', () => post(routes.payments, '/api/v1/payments', { booking_id: 'CC-GUEST1', amount: 300, method: 'revolut', reason })],
    [
      'submit and comment on a feature request',
      async () => {
        await post(routes.featureRequests, '/api/v1/feature-requests', { title: 'Quiet idea', problem: 'Hard to see', proposal: 'Make it bigger', area: 'website', reason });
        return post(routes.featureRequestComments, '/api/v1/feature-requests/FR-0001/comments', { text: 'More', reason }, { params: { id: 'FR-0001' } });
      },
    ],
  ])('%s sends no email, Stripe call, tracking event or HTTP request', async (_name, run) => {
    const res = await run();
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    expectNothingSent();
  });
});

describe('the outbound guard', () => {
  const booking = makeGuestBooking();

  it('blocks email, Stripe and Meta while running as claude', async () => {
    await runAsSource('claude', async () => {
      await expect(sendHtmlEmail({ to: 'x@example.com', subject: 's', html: 'h' })).rejects.toBeInstanceOf(OutboundBlockedError);
      expect(() => getStripe()).toThrow(OutboundBlockedError);
      await expect(getStripeAsync()).rejects.toBeInstanceOf(OutboundBlockedError);
      await expect(sendMetaCapiPurchase(booking)).rejects.toBeInstanceOf(OutboundBlockedError);
    });
  });

  it('stays on across awaits and timers inside the claude context', async () => {
    await runAsSource('claude', async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      await expect(sendHtmlEmail({ to: 'x@example.com', subject: 's', html: 'h' })).rejects.toBeInstanceOf(OutboundBlockedError);
    });
  });

  it('does not affect normal (Studio and website) work', async () => {
    const result = await sendHtmlEmail({ to: 'x@example.com', subject: 's', html: 'h' });
    expect(result).toMatchObject({ success: true, mocked: true });
    expect(getStripe()).toBeNull();
  });
});

describe('scheduled guest emails skip held and cancelled bookings', () => {
  function dueSoon(ref: string, email: string, extra: Record<string, unknown> = {}) {
    return makeGuestBooking({
      bookingRef: ref,
      customerEmail: email,
      checkinDate: addDays(todayIso(), 10),
      checkoutDate: addDays(todayIso(), 12),
      remainingBalance: 250,
      ...extra,
    });
  }

  async function runCron() {
    const { runScheduledBookingEmails } = await import('../src/lib/booking-mail-send');
    await runScheduledBookingEmails('https://cosycanvasco.com');
    return (sendHtmlEmail as unknown as ReturnType<typeof vi.fn>).mock.calls.map((args) => (args[0] as { to: string }).to);
  }

  it('emails only the booking that is not held or cancelled', async () => {
    kv = resetEnv({
      bookings: [
        dueSoon('CC-OPEN', 'open@example.com'),
        dueSoon('CC-HELD', 'held@example.com', { autoMailHold: { since: new Date().toISOString(), reason: 'test', by: 'Claude' } }),
        dueSoon('CC-CANC', 'cancelled@example.com', { manualStatus: 'cancelled' }),
      ],
    });
    expect(await runCron()).toEqual(['open@example.com']);
  });

  it('a date change through the API puts the booking on hold so the cron leaves it alone', async () => {
    kv = resetEnv({ bookings: [dueSoon('CC-MOVE', 'move@example.com')] });
    const res = await patch(
      routes.booking,
      '/api/v1/bookings/CC-MOVE',
      { start_date: addDays(todayIso(), 11), end_date: addDays(todayIso(), 13), reason },
      { params: { id: 'CC-MOVE' } },
    );
    expect(res.status).toBe(200);
    expect(res.body.data.auto_email_hold).toMatchObject({ by: 'Claude' });
    expect(guestBookings(kv)[0].autoMailHold?.reason).toMatch(/Claude changed dates/);
    expect(await runCron()).toEqual([]);
  });

  it('payment emails are skipped for a held booking', async () => {
    const { runPaymentEmails } = await import('../src/lib/booking-mail-send');
    const held = dueSoon('CC-HELD2', 'held2@example.com', { autoMailHold: { since: '2027-01-01T00:00:00Z', reason: 'x', by: 'Claude' } });
    await runPaymentEmails(held, 'https://cosycanvasco.com');
    expect(sendHtmlEmail).not.toHaveBeenCalled();
  });
});
