import { beforeEach, describe, expect, it } from 'vitest';
import type { FakeKV } from './helpers/fake-kv';
import { get, guestBookings, makeGuestBooking, opsStore, patch, post, READ_KEY, reason, resetEnv, routes } from './helpers/harness';

let kv: FakeKV;
beforeEach(() => {
  kv = resetEnv();
});

const ids = (res: { body: { data: { id: string }[] } }) => res.body.data.map((row) => row.id);

describe('GET /api/v1/bookings', () => {
  it('lists confirmed jobs and guest bookings, not enquiries', async () => {
    const res = await get(routes.bookings, '/api/v1/bookings', { key: READ_KEY });
    expect(res.status).toBe(200);
    expect(ids(res)).toEqual(expect.arrayContaining(['job-charlotte-2027', 'job-gravel-north-2027', 'CC-GUEST1', 'CC-GUEST2']));
    expect(ids(res)).not.toContain('job-jamie-2027');
    expect(res.body.total).toBe(res.body.data.length);
    expect(res.headers.get('cache-control')).toMatch(/no-store/);
  });

  it('filters by kind, type, status and date range', async () => {
    expect(ids(await get(routes.bookings, '/api/v1/bookings?kind=guest')).sort()).toEqual(['CC-GUEST1', 'CC-GUEST2']);
    const weddings = await get(routes.bookings, '/api/v1/bookings?kind=job&type=wedding');
    expect(weddings.body.data.every((row: { type: string }) => row.type === 'wedding')).toBe(true);
    expect(ids(await get(routes.bookings, '/api/v1/bookings?status=paid_in_full'))).toEqual(['CC-GUEST2']);
    expect(ids(await get(routes.bookings, '/api/v1/bookings?kind=guest&from=2027-08-01&to=2027-08-31'))).toEqual(['CC-GUEST2']);
  });

  it('filters by updated_since', async () => {
    const res = await get(routes.bookings, '/api/v1/bookings?kind=guest&updated_since=2027-01-15T00:00:00Z');
    expect(ids(res)).toEqual(['CC-GUEST2']);
  });

  it('paginates with next_cursor', async () => {
    const first = await get(routes.bookings, '/api/v1/bookings?limit=2');
    expect(first.body.data).toHaveLength(2);
    expect(first.body.next_cursor).toBeTruthy();
    const second = await get(routes.bookings, `/api/v1/bookings?limit=2&cursor=${encodeURIComponent(first.body.next_cursor)}`);
    expect(ids(second).some((id: string) => ids(first).includes(id))).toBe(false);
  });

  it('returns ISO 8601 dates', async () => {
    const res = await get(routes.bookings, '/api/v1/bookings?kind=guest');
    const row = res.body.data.find((entry: { id: string }) => entry.id === 'CC-GUEST1');
    expect(row.start_date).toBe('2027-06-04');
    expect(row.created_at).toBe('2027-01-10T10:00:00.000Z');
  });
});

describe('GET /api/v1/bookings/:id', () => {
  it('returns a job with its customer', async () => {
    const res = await get(routes.booking, '/api/v1/bookings/job-connie-2027', { params: { id: 'job-connie-2027' } });
    expect(res.body.data).toMatchObject({ id: 'job-connie-2027', kind: 'job', type: 'wedding', customer: { name: 'Connie Dale', email: 'connie.dale@live.co.uk' } });
  });

  it('returns a guest booking', async () => {
    const res = await get(routes.booking, '/api/v1/bookings/CC-GUEST1', { params: { id: 'CC-GUEST1' } });
    expect(res.body.data).toMatchObject({ id: 'CC-GUEST1', kind: 'guest', status: 'balance_due', totals: { total: 400, paid: 100, balance_due: 300 } });
  });

  it('404s for unknown ids', async () => {
    expect((await get(routes.booking, '/api/v1/bookings/CC-NOPE', { params: { id: 'CC-NOPE' } })).status).toBe(404);
  });
});

describe('GET /api/v1/enquiries', () => {
  it('lists open pipeline jobs only', async () => {
    const res = await get(routes.enquiries, '/api/v1/enquiries');
    expect(ids(res)).toEqual(expect.arrayContaining(['job-jamie-2027', 'job-connie-2027', 'job-thomas-darcy-2027']));
    expect(res.body.data.every((row: { status: string }) => ['enquiry', 'quote', 'agreement_sent'].includes(row.status))).toBe(true);
    expect(ids(await get(routes.enquiries, '/api/v1/enquiries?status=enquiry'))).toEqual(['job-jamie-2027']);
  });
});

describe('GET /api/v1/customers/:id', () => {
  it('returns only name, email and phone', async () => {
    const res = await get(routes.customer, '/api/v1/customers/cli-connie', { params: { id: 'cli-connie' } });
    expect(res.body.data).toEqual({ id: 'cli-connie', name: 'Connie Dale', email: 'connie.dale@live.co.uk', phone: '+447979687832' });
  });

  it('finds guest-only customers by email', async () => {
    const res = await get(routes.customer, '/api/v1/customers/GEMMA%40example.com', { params: { id: 'GEMMA@example.com' } });
    expect(res.body.data).toMatchObject({ name: 'Gemma Guest', email: 'gemma@example.com' });
  });
});

describe('GET /api/v1/kit', () => {
  it('lists stock with allocations, and peak demand for a window', async () => {
    const all = await get(routes.kit, '/api/v1/kit?limit=100');
    expect(all.status).toBe(200);
    const tent = all.body.data.find((row: { id: string }) => row.id === 'inv-tent-5m');
    expect(tent).toBeTruthy();
    const window = await get(routes.kit, '/api/v1/kit?from=2027-07-23&to=2027-07-25&limit=100');
    const tentWindow = window.body.data.find((row: { id: string }) => row.id === 'inv-tent-5m');
    expect(JSON.stringify(tentWindow)).toMatch(/peak/);
  });

  it('lists one job’s provisional allocations', async () => {
    await post(routes.allocations, '/api/v1/allocations', { booking_id: 'job-jamie-2027', item_id: 'inv-tent-5m', qty: 3, reason });
    const res = await get(routes.kit, '/api/v1/kit?booking_id=job-jamie-2027&provisional=true');
    expect(JSON.stringify(res.body)).toMatch(/"provisional":true/);
  });
});

describe('GET /api/v1/payments', () => {
  it('lists Ops and guest payments without card details', async () => {
    const res = await get(routes.payments, '/api/v1/payments?limit=100');
    expect(res.status).toBe(200);
    const sources = new Set(res.body.data.map((row: { source: string }) => row.source));
    expect(sources).toEqual(new Set(['ops', 'guest_stripe']));
    expect(JSON.stringify(res.body)).not.toMatch(/card|last4|brand|exp_month|cvc/i);
  });

  it('filters by booking and source', async () => {
    const res = await get(routes.payments, '/api/v1/payments?booking_id=CC-GUEST2');
    expect(res.body.data).toEqual([expect.objectContaining({ booking_id: 'CC-GUEST2', source: 'guest_stripe', amount: 400, stripe_reference: 'pi_test_123' })]);
    const ops = await get(routes.payments, '/api/v1/payments?source=ops&booking_id=job-gravel-north-2027');
    expect(ids(ops).sort()).toEqual(['pay-gn-balance', 'pay-gn-deposit']);
  });
});

describe('GET /api/v1/events', () => {
  it('shows tents booked against capacity', async () => {
    kv = resetEnv({
      bookings: Array.from({ length: 3 }, (_, index) =>
        makeGuestBooking({ bookingRef: `CC-CON-${index}`, eventSlug: 'connie-and-ben', checkinDate: '2027-05-28', checkoutDate: '2027-05-30' }),
      ),
    });
    const res = await get(routes.events, '/api/v1/events?type=wedding');
    const connie = res.body.data.find((row: { id: string }) => row.id === 'job-connie-2027');
    expect(connie.capacity).toMatchObject({ tents_capacity: 30, tents_booked: 3, tents_remaining: 27, over_by: 0 });
    expect(connie.capacity.booked_by_size['5m']).toBe(3);
    expect(connie.linked_guest_bookings).toBe(3);
  });
});

describe('POST /api/v1/enquiries', () => {
  it('creates a customer and an enquiry', async () => {
    const res = await post(routes.enquiries, '/api/v1/enquiries', {
      customer: { name: 'Fiona Field', email: 'Fiona@Example.com', phone: '07700 900111' },
      type: 'wedding',
      start_date: '2027-09-10',
      end_date: '2027-09-12',
      guests: 80,
      venue: 'Fife',
      source_email_url: 'https://mail.google.com/mail/u/0/#inbox/abc',
      notes: 'Wants 10 tents',
      reason,
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ kind: 'job', status: 'enquiry', type: 'wedding', start_date: '2027-09-10', guests: 80, source: 'email' });
    expect(res.body.data.customer.email).toBe('fiona@example.com');
    expect(res.body.data.notes).toMatch(/Claude\] Wants 10 tents/);
    expect(res.body.audit_id).toMatch(/^\d{13}-[a-f0-9]{8}$/);
  });

  it('reuses an existing customer matched by email, filling gaps only', async () => {
    const res = await post(routes.enquiries, '/api/v1/enquiries', {
      customer: { name: 'Someone Else', email: 'CONNIE.DALE@live.co.uk', phone: '07000 000000' },
      type: 'event',
      reason,
    });
    expect(res.body.customer_id).toBe('cli-connie');
    const client = (await opsStore(kv)).clients.find((entry) => entry.id === 'cli-connie')!;
    expect(client.name).toBe('Connie Dale');
    expect(client.phone).toBe('+447979687832');
  });
});

describe('PATCH /api/v1/bookings/:id', () => {
  it('updates a job’s numbers, site, agreement and next step', async () => {
    const res = await patch(
      routes.booking,
      '/api/v1/bookings/job-connie-2027',
      {
        guests: 120,
        tents_estimate: 28,
        site: { venue: 'Scoughall Farm', postcode: 'EH39 5PW', what3words: 'cats.dogs.mice' },
        agreement_signed: true,
        agreement_signed_at: '2027-02-01',
        next_step: 'Chase deposit',
        reason,
      },
      { params: { id: 'job-connie-2027' } },
    );
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      guests: 120,
      agreement_signed: true,
      agreement_signed_at: '2027-02-01',
      next_step: 'Chase deposit',
      site: { postcode: 'EH39 5PW', what3words: 'cats.dogs.mice' },
    });
  });

  it('confirming a job marks the agreement signed today', async () => {
    const res = await patch(routes.booking, '/api/v1/bookings/job-jamie-2027', { status: 'confirmed', reason }, { params: { id: 'job-jamie-2027' } });
    expect(res.body.data.status).toBe('confirmed');
    expect(res.body.data.agreement_signed).toBe(true);
    expect(res.body.data.agreement_signed_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('moves guest dates, recomputes nights and holds automatic emails', async () => {
    const res = await patch(
      routes.booking,
      '/api/v1/bookings/CC-GUEST1',
      { start_date: '2027-06-05', end_date: '2027-06-08', site: { pitch_detail: 'Near the gate' }, next_step: 'Confirm pitch', reason },
      { params: { id: 'CC-GUEST1' } },
    );
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ start_date: '2027-06-05', end_date: '2027-06-08', nights: 3, next_step: 'Confirm pitch' });
    expect(res.body.data.site.pitch_detail).toBe('Near the gate');
    expect(res.body.data.auto_email_hold.reason).toMatch(/dates/);
    expect(res.body.warnings.join(' ')).toMatch(/on hold/);
  });

  it('does not hold emails for a note-only style change', async () => {
    const res = await patch(routes.booking, '/api/v1/bookings/CC-GUEST1', { next_step: 'Call', reason }, { params: { id: 'CC-GUEST1' } });
    expect(res.body.data.auto_email_hold).toBeNull();
  });
});

describe('POST /api/v1/notes', () => {
  it('adds notes to jobs, guest bookings and customers', async () => {
    const job = await post(routes.notes, '/api/v1/notes', { target: { kind: 'enquiry', id: 'job-jamie-2027' }, text: 'Rang back', reason });
    expect(job.status).toBe(201);
    expect(job.body.data.notes).toMatch(/Claude\] Rang back$/);
    const guest = await post(routes.notes, '/api/v1/notes', { target: { kind: 'booking', id: 'CC-GUEST1' }, text: 'Dog coming', reason });
    expect(guest.body.data.notes).toMatch(/Dog coming/);
    expect(guestBookings(kv).find((entry) => entry.bookingRef === 'CC-GUEST1')?.internalNotes).toMatch(/Dog coming/);
    const customer = await post(routes.notes, '/api/v1/notes', { target: { kind: 'customer', id: 'connie.dale@live.co.uk' }, text: 'Prefers calls', reason });
    expect(customer.body.data.id).toBe('cli-connie');
  });

  it('asks for upsert_customer when a guest has no customer record', async () => {
    const res = await post(routes.notes, '/api/v1/notes', { target: { kind: 'customer', id: 'gemma@example.com' }, text: 'x', reason });
    expect(res.status).toBe(404);
    expect(res.body.error.message).toMatch(/upsert_customer/);
  });
});

describe('POST /api/v1/customers/upsert', () => {
  it('creates once, then updates the same customer whatever the email case', async () => {
    const created = await post(routes.customerUpsert, '/api/v1/customers/upsert', { email: 'Dana@Example.com', name: 'Dana', reason });
    expect(created.status).toBe(201);
    expect(created.body.created).toBe(true);
    const updated = await post(routes.customerUpsert, '/api/v1/customers/upsert', { email: ' DANA@example.COM ', phone: '07700 900222', reason });
    expect(updated.status).toBe(200);
    expect(updated.body.created).toBe(false);
    expect(updated.body.data).toEqual({ id: created.body.data.id, name: 'Dana', email: 'dana@example.com', phone: '07700 900222' });
    const matches = (await opsStore(kv)).clients.filter((client) => client.email.toLowerCase() === 'dana@example.com');
    expect(matches).toHaveLength(1);
  });
});

describe('POST /api/v1/allocations', () => {
  it('creates a provisional allocation marked as Claude’s', async () => {
    const res = await post(routes.allocations, '/api/v1/allocations', { booking_id: 'job-connie-2027', item_id: 'inv-tent-5m', qty: 4, notes: 'Pencilled', reason });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ booking_id: 'job-connie-2027', item_id: 'inv-tent-5m', qty: 4, provisional: true, created_by: 'claude' });
  });

  it('warns about overbooking and about jobs that are not live', async () => {
    const over = await post(routes.allocations, '/api/v1/allocations', { booking_id: 'job-thomas-darcy-2027', item_id: 'inv-tent-5m', qty: 400, reason });
    expect(over.status).toBe(201);
    expect(over.body.warnings.join(' ')).toMatch(/Overbooked|not been counted/);
    await patch(routes.booking, '/api/v1/bookings/job-jamie-2027', { status: 'cancelled', reason }, { params: { id: 'job-jamie-2027' } });
    const lost = await post(routes.allocations, '/api/v1/allocations', { booking_id: 'job-jamie-2027', item_id: 'inv-tent-5m', qty: 1, reason });
    expect(lost.body.warnings.join(' ')).toMatch(/lost/);
  });
});

describe('POST /api/v1/payments', () => {
  it('records a Revolut payment on a job', async () => {
    const res = await post(routes.payments, '/api/v1/payments', {
      booking_id: 'job-gravel-north-2027',
      amount: 1250.5,
      method: 'revolut',
      paid_date: '2026-12-01',
      type: 'deposit',
      reference: 'REV-123',
      reason,
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ source: 'ops', amount: 1250.5, method: 'revolut', paid_date: '2026-12-01', type: 'deposit', status: 'paid', stripe_reference: null });
    const saved = (await opsStore(kv)).payments.find((payment) => payment.id === res.body.data.id)!;
    expect(saved.stripeInvoiceId).toBeFalsy();
    expect(saved.notes).toMatch(/Ref REV-123/);
  });

  it('records a bank transfer on a guest booking and reduces the balance', async () => {
    const res = await post(routes.payments, '/api/v1/payments', { booking_id: 'CC-GUEST1', amount: 120, method: 'bank_transfer', reference: 'BT1', reason });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ source: 'guest_manual', amount: 120, method: 'bank_transfer', reference: 'BT1' });
    const saved = guestBookings(kv).find((entry) => entry.bookingRef === 'CC-GUEST1')!;
    expect(saved.remainingBalance).toBe(180);
    expect(saved.manualPayments).toHaveLength(1);
    expect(saved.autoMailHold?.by).toBe('Claude');
    const listed = await get(routes.payments, '/api/v1/payments?source=guest_manual');
    expect(listed.body.data).toHaveLength(1);
  });

  it('warns when the amount is more than is owed', async () => {
    const res = await post(routes.payments, '/api/v1/payments', { booking_id: 'CC-GUEST2', amount: 50, method: 'cash', reason });
    expect(res.body.warnings.join(' ')).toMatch(/more than/);
  });
});
