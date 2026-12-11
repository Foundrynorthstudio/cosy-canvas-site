import type { BookingRecord, ManualBookingPayment } from '../booking';
import { getAllBookings } from '../booking-store';
import { normalizeGuestEmail } from '../guest-store';
import {
  addDays,
  daysBetween,
  demandByDay,
  demandSources,
  formatGbp,
  jobFinancials,
  jobWindow,
  todayIso,
  usableQty,
} from '../ops-metrics';
import { createRecord, logJobActivity, OpsError, updateRecord } from '../ops-store';
import {
  JOB_TYPES,
  labelFor,
  LIVE_STAGES,
  type OpsClient,
  type OpsJob,
  type OpsKitAllocation,
  type OpsPayment,
  type OpsStore,
} from '../ops-types';
import { nextFeatureRequestId, type FeatureRequest } from '../feature-request-store';
import type { ApiPrincipal } from './auth';
import { commitBookings, commitFeatureRequests, commitOps, type CommitMeta } from './commit';
import { ApiError, badRequest, notFound } from './errors';
import { getBooking, getCustomer, isJobId } from './reads';
import type {
  AddNoteBody,
  AllocateKitBody,
  CreateEnquiryBody,
  CreateFeatureRequestBody,
  FeatureRequestCommentBody,
  RecordPaymentBody,
  UpsertCustomerBody,
  UpdateBookingBody,
} from './schemas';
import { allocationView, clientView, featureRequestView, guestPaymentViews, opsPaymentView } from './views';

export const ACTOR = 'claude';
const ACTOR_LABEL = 'Claude';

function meta(principal: ApiPrincipal, action: string, reason: string): CommitMeta {
  return { actor: ACTOR, keyId: principal.keyId, action, reason };
}

/** Ops store helpers throw OpsError; surface them as API errors with the same status. */
async function wrapOps<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof OpsError) throw new ApiError(error.status, error.status === 404 ? 'not_found' : 'invalid_request', error.message);
    throw error;
  }
}

function noteLine(text: string): string {
  return `[${todayIso()} ${ACTOR_LABEL}] ${text}`;
}

function appendText(existing: string | undefined, line: string): string {
  return existing && existing.trim() ? `${existing.replace(/\s+$/, '')}\n${line}` : line;
}

function findClientByEmail(store: OpsStore, email: string): OpsClient[] {
  const key = normalizeGuestEmail(email);
  return store.clients.filter((client) => client.email && normalizeGuestEmail(client.email) === key);
}

function findJob(store: OpsStore, id: string): OpsJob {
  const job = store.jobs.find((entry) => entry.id === id);
  if (!job) throw notFound('Booking');
  return job;
}

function findGuestBooking(bookings: BookingRecord[], ref: string): BookingRecord {
  const booking = bookings.find((entry) => entry.bookingRef === ref);
  if (!booking) throw notFound('Booking');
  return booking;
}

function rejectFields(fields: string[], where: string): void {
  if (fields.length) throw badRequest(`${fields.join(', ')} cannot be set on ${where}.`, { fields });
}

// ---------- create_enquiry ----------

export async function createEnquiry(principal: ApiPrincipal, body: CreateEnquiryBody) {
  const result = await wrapOps(() =>
    commitOps(meta(principal, 'create_enquiry', body.reason), (store, rec) => {
      const warnings: string[] = [];
      let client: OpsClient | undefined;
      if (body.customer.email) {
        const matches = findClientByEmail(store, body.customer.email);
        if (matches.length > 1) warnings.push(`${matches.length} customers share ${body.customer.email}; used the first.`);
        client = matches[0];
      }
      if (client) {
        rec.track('clients', client);
        // Fill gaps only: an enquiry email should not overwrite details staff already hold.
        if (!client.phone && body.customer.phone) client.phone = body.customer.phone;
        if (!client.organisation && body.customer.organisation) client.organisation = body.customer.organisation;
        if (!client.name) client.name = body.customer.name;
      } else {
        client = createRecord(store, 'clients', {
          name: body.customer.name,
          email: body.customer.email ?? '',
          phone: body.customer.phone ?? '',
          organisation: body.customer.organisation ?? '',
          source: body.source,
        }) as unknown as OpsClient;
        rec.create('clients', client);
      }
      const typeLabel = labelFor(JOB_TYPES, body.type);
      const title =
        body.title || `${body.customer.organisation || body.customer.name} · ${typeLabel}${body.start_date ? ` ${body.start_date}` : ''}`;
      const job = createRecord(store, 'jobs', {
        title,
        clientId: client.id,
        type: body.type,
        stage: 'enquiry',
        enquiryDate: todayIso(),
        arrivalDate: body.start_date ?? '',
        departureDate: body.end_date ?? '',
        guests: body.guests ?? 0,
        tentsEstimate: body.tents_estimate ?? 0,
        venue: body.venue ?? '',
        postcode: body.postcode ?? '',
        source: body.source,
        sourceEmailUrl: body.source_email_url ?? '',
        notes: body.notes ? noteLine(body.notes) : '',
      }) as unknown as OpsJob;
      logJobActivity(store, job.id, `Created by ${ACTOR_LABEL}: ${body.reason}`);
      rec.create('jobs', job);
      return { result: { id: job.id, customer_id: client.id }, summary: `Created enquiry ${title}`, warnings };
    }),
  );
  return { data: await getBooking(result.result.id), customer_id: result.result.customer_id, audit_id: result.auditId, warnings: result.warnings };
}

// ---------- update_booking ----------

const JOB_ONLY_FIELDS = ['setup_date', 'takedown_date', 'tents_estimate'] as const;
const JOB_ONLY_SITE = ['venue', 'postcode'] as const;
const GUEST_ONLY_SITE = ['campsite_location', 'pitch_detail', 'access_notes'] as const;

export async function updateBooking(principal: ApiPrincipal, id: string, body: UpdateBookingBody) {
  if (isJobId(id)) return updateJob(principal, id, body);
  return updateGuestBooking(principal, id, body);
}

async function updateJob(principal: ApiPrincipal, id: string, body: UpdateBookingBody) {
  rejectFields(
    GUEST_ONLY_SITE.filter((key) => body.site?.[key] !== undefined).map((key) => `site.${key}`),
    'Ops jobs (use notes, or the job page in the Studio)',
  );
  if (body.status === 'active') throw badRequest('Use a stage for jobs: enquiry, quote, agreement_sent, confirmed, closed or lost (or cancelled).');
  const result = await wrapOps(() =>
    commitOps(meta(principal, 'update_booking', body.reason), (store, rec) => {
      const job = findJob(store, id);
      rec.track('jobs', job);
      const patch: Record<string, unknown> = {};
      if (body.status) patch.stage = body.status === 'cancelled' ? 'lost' : body.status;
      if (body.start_date !== undefined) patch.arrivalDate = body.start_date;
      if (body.end_date !== undefined) patch.departureDate = body.end_date;
      if (body.setup_date !== undefined) patch.setupDate = body.setup_date;
      if (body.takedown_date !== undefined) patch.takedownDate = body.takedown_date;
      if (body.guests !== undefined) patch.guests = body.guests;
      if (body.tents_estimate !== undefined) patch.tentsEstimate = body.tents_estimate;
      if (body.site?.venue !== undefined) patch.venue = body.site.venue;
      if (body.site?.postcode !== undefined) patch.postcode = body.site.postcode;
      if (body.site?.what3words !== undefined) patch.what3words = body.site.what3words;
      if (body.agreement_signed !== undefined) patch.agreementSigned = body.agreement_signed;
      if (body.agreement_signed_at !== undefined) patch.agreementSignedAt = body.agreement_signed_at;
      if (body.next_step !== undefined) patch.nextStepNote = body.next_step;

      const arrival = (patch.arrivalDate as string | undefined) ?? job.arrivalDate;
      const departure = (patch.departureDate as string | undefined) ?? job.departureDate;
      if (arrival && departure && departure < arrival) throw badRequest('end_date would be before start_date.');

      updateRecord(store, 'jobs', id, patch);
      if (job.stage === 'confirmed' && !job.agreementSigned) job.agreementSigned = true;
      if (job.agreementSigned && !job.agreementSignedAt && (body.agreement_signed || body.status === 'confirmed')) {
        job.agreementSignedAt = todayIso();
      }
      logJobActivity(store, id, `Updated by ${ACTOR_LABEL}: ${body.reason}`);
      return { result: id, summary: `Updated ${job.title}` };
    }),
  );
  return { data: await getBooking(id), audit_id: result.auditId, warnings: result.warnings };
}

async function updateGuestBooking(principal: ApiPrincipal, ref: string, body: UpdateBookingBody) {
  rejectFields(
    [
      ...JOB_ONLY_FIELDS.filter((key) => body[key] !== undefined),
      ...JOB_ONLY_SITE.filter((key) => body.site?.[key] !== undefined).map((key) => `site.${key}`),
    ],
    'guest bookings',
  );
  if (body.status && body.status !== 'cancelled' && body.status !== 'active') {
    throw badRequest('Guest bookings can only be set to "cancelled" or back to "active"; payment status follows payments.');
  }
  const result = await commitBookings(meta(principal, 'update_booking', body.reason), (bookings, rec) => {
    const booking = findGuestBooking(bookings, ref);
    rec.track('bookings', booking);
    const warnings: string[] = [];
    const holdTriggers: string[] = [];

    if (body.status) {
      const next = body.status === 'cancelled' ? 'cancelled' : null;
      if ((booking.manualStatus ?? null) !== next) holdTriggers.push('status');
      booking.manualStatus = next;
      if (next === 'cancelled') {
        warnings.push('Cancelled in the Studio only. No refund or Stripe change was made; refund in the Studio if one is due.');
      }
    }
    const checkin = body.start_date ?? booking.checkinDate;
    const checkout = body.end_date ?? booking.checkoutDate;
    if (checkin && checkout && checkout < checkin) throw badRequest('end_date would be before start_date.');
    if (body.start_date !== undefined && body.start_date !== booking.checkinDate) holdTriggers.push('dates');
    if (body.end_date !== undefined && body.end_date !== booking.checkoutDate && !holdTriggers.includes('dates')) holdTriggers.push('dates');
    if (body.start_date !== undefined) booking.checkinDate = body.start_date;
    if (body.end_date !== undefined) booking.checkoutDate = body.end_date;
    if ((body.start_date !== undefined || body.end_date !== undefined) && checkin && checkout) {
      booking.nights = Math.max(1, daysBetween(checkin, checkout));
    }
    if (body.guests !== undefined) booking.guests = body.guests;
    if (body.site) {
      const logistics = { pitchDetail: '', pitchW3w: '', accessNotes: '', ...(booking.logistics || {}) };
      if (body.site.what3words !== undefined) logistics.pitchW3w = body.site.what3words;
      if (body.site.pitch_detail !== undefined) logistics.pitchDetail = body.site.pitch_detail;
      if (body.site.access_notes !== undefined) logistics.accessNotes = body.site.access_notes;
      booking.logistics = logistics;
      if (body.site.campsite_location !== undefined) booking.campsiteLocation = body.site.campsite_location;
    }
    if (body.agreement_signed !== undefined) booking.agreementSigned = body.agreement_signed;
    if (body.agreement_signed_at !== undefined) booking.agreementSignedAt = body.agreement_signed_at;
    if (body.agreement_signed && !booking.agreementSignedAt) booking.agreementSignedAt = todayIso();
    if (body.next_step !== undefined) booking.nextStep = body.next_step;

    if (holdTriggers.length) {
      booking.autoMailHold = {
        since: new Date().toISOString(),
        reason: `${ACTOR_LABEL} changed ${holdTriggers.join(' and ')}: ${body.reason}`,
        by: ACTOR_LABEL,
      };
      warnings.push('Automatic guest emails are on hold for this booking until someone clears the hold in the Studio.');
    }
    booking.updatedAt = new Date().toISOString();
    return { result: ref, summary: `Updated booking ${ref}`, warnings };
  });
  return { data: await getBooking(ref), audit_id: result.auditId, warnings: result.warnings };
}

// ---------- add_note ----------

export async function addNote(principal: ApiPrincipal, body: AddNoteBody) {
  const { kind, id } = body.target;
  const line = noteLine(body.text);
  if (kind === 'customer') {
    const result = await wrapOps(() =>
      commitOps(meta(principal, 'add_note', body.reason), (store, rec) => {
        const client =
          store.clients.find((entry) => entry.id === id) || (id.includes('@') ? findClientByEmail(store, id)[0] : undefined);
        if (!client) {
          throw new ApiError(404, 'not_found', 'Customer not found. Guest-only customers need a customer record first: call upsert_customer.');
        }
        rec.track('clients', client);
        client.notes = appendText(client.notes, line);
        client.updatedAt = new Date().toISOString();
        return { result: client.id, summary: `Note on customer ${client.name || client.email}` };
      }),
    );
    return { data: await getCustomer(result.result), note: line, audit_id: result.auditId, warnings: result.warnings };
  }
  if (isJobId(id)) {
    const result = await wrapOps(() =>
      commitOps(meta(principal, 'add_note', body.reason), (store, rec) => {
        const job = findJob(store, id);
        rec.track('jobs', job);
        job.notes = appendText(job.notes, line);
        job.updatedAt = new Date().toISOString();
        logJobActivity(store, id, `Note added by ${ACTOR_LABEL}`);
        return { result: id, summary: `Note on ${job.title}` };
      }),
    );
    return { data: await getBooking(id), note: line, audit_id: result.auditId, warnings: result.warnings };
  }
  if (kind === 'enquiry') throw notFound('Enquiry');
  const result = await commitBookings(meta(principal, 'add_note', body.reason), (bookings, rec) => {
    const booking = findGuestBooking(bookings, id);
    rec.track('bookings', booking);
    booking.internalNotes = appendText(booking.internalNotes, line);
    booking.updatedAt = new Date().toISOString();
    return { result: id, summary: `Note on booking ${id}` };
  });
  return { data: await getBooking(id), note: line, audit_id: result.auditId, warnings: result.warnings };
}

// ---------- upsert_customer ----------

export async function upsertCustomer(principal: ApiPrincipal, body: UpsertCustomerBody) {
  const result = await wrapOps(() =>
    commitOps(meta(principal, 'upsert_customer', body.reason), (store, rec) => {
      const warnings: string[] = [];
      const matches = findClientByEmail(store, body.email);
      if (matches.length > 1) warnings.push(`${matches.length} customers share ${body.email}; updated the first.`);
      const existing = matches[0];
      if (existing) {
        rec.track('clients', existing);
        updateRecord(store, 'clients', existing.id, {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.phone !== undefined ? { phone: body.phone } : {}),
          ...(body.organisation !== undefined ? { organisation: body.organisation } : {}),
          ...(body.source !== undefined ? { source: body.source } : {}),
        });
        return { result: { client: existing, created: false }, summary: `Updated customer ${body.email}`, warnings };
      }
      if (!body.name) throw badRequest('name is required to create a new customer.');
      const client = createRecord(store, 'clients', {
        name: body.name,
        email: body.email,
        phone: body.phone ?? '',
        organisation: body.organisation ?? '',
        source: body.source ?? '',
      }) as unknown as OpsClient;
      rec.create('clients', client);
      return { result: { client, created: true }, summary: `Created customer ${body.email}`, warnings };
    }),
  );
  return {
    status: result.result.created ? 201 : 200,
    data: clientView(result.result.client),
    created: result.result.created,
    audit_id: result.auditId,
    warnings: result.warnings,
  };
}

// ---------- allocate_kit_provisional ----------

export async function allocateKitProvisional(principal: ApiPrincipal, body: AllocateKitBody) {
  if (!isJobId(body.booking_id)) {
    throw badRequest('Guest bookings get kit automatically from their tent package. Allocate against an Ops job or event id (job_…).');
  }
  const bookings = await getAllBookings();
  const result = await wrapOps(() =>
    commitOps(meta(principal, 'allocate_kit_provisional', body.reason), (store, rec) => {
      const job = findJob(store, body.booking_id);
      const item = store.inventory.find((entry) => entry.id === body.item_id);
      if (!item) throw notFound('Kit item');
      const warnings: string[] = [];
      if (store.allocations.some((entry) => entry.jobId === job.id && entry.itemId === item.id)) {
        warnings.push(`${item.name} is already allocated to this job; this adds another line.`);
      }
      const allocation = createRecord(store, 'allocations', {
        jobId: job.id,
        itemId: item.id,
        qty: body.qty,
        notes: body.notes ?? '',
        provisional: true,
      }) as unknown as OpsKitAllocation;
      allocation.createdBy = ACTOR;
      rec.create('allocations', allocation);
      logJobActivity(store, job.id, `${ACTOR_LABEL} pencilled in ${body.qty} × ${item.name} (provisional)`);

      if (!LIVE_STAGES.includes(job.stage)) {
        warnings.push(`This job is ${job.stage}, so the allocation does not count against capacity until it is live again.`);
      }
      const window = jobWindow(job);
      const usable = usableQty(item, store);
      if (!window) warnings.push('The job has no dates yet, so availability could not be checked.');
      else if (usable == null) warnings.push(`${item.name} has not been counted yet, so availability could not be checked.`);
      else {
        const days = demandByDay(demandSources(store, bookings, LIVE_STAGES), window.start, window.end).get(item.id);
        let peak = 0;
        let peakDate = '';
        for (const [day, qty] of days || []) {
          if (qty > peak) {
            peak = qty;
            peakDate = day;
          }
        }
        if (peak > usable) warnings.push(`Overbooked: ${peak} ${item.name} needed on ${peakDate} but only ${usable} usable.`);
      }
      return { result: allocationView(store, allocation), summary: `Provisional ${body.qty} × ${item.name} on ${job.title}`, warnings };
    }),
  );
  return { status: 201, data: result.result, audit_id: result.auditId, warnings: result.warnings };
}

// ---------- record_payment ----------

export async function recordPayment(principal: ApiPrincipal, body: RecordPaymentBody) {
  const paidDate = body.paid_date ?? todayIso();
  if (paidDate > todayIso()) throw badRequest('paid_date cannot be in the future.');
  if (paidDate < addDays(todayIso(), -730)) throw badRequest('paid_date is more than two years ago.');
  const noteParts = [body.reference && `Ref ${body.reference}`, body.note, `Recorded by ${ACTOR_LABEL}`].filter(Boolean);

  if (isJobId(body.booking_id)) {
    const bookings = await getAllBookings();
    const result = await wrapOps(() =>
      commitOps(meta(principal, 'record_payment', body.reason), (store, rec) => {
        const job = findJob(store, body.booking_id);
        const client = store.clients.find((entry) => entry.id === job.clientId);
        const before = jobFinancials(store, job, bookings);
        const warnings: string[] = [];
        if (body.amount > before.stillToCollect + 0.01) {
          warnings.push(`This is more than the ${formatGbp(before.stillToCollect, true)} still to collect on the job.`);
        }
        const payment = createRecord(store, 'payments', {
          jobId: job.id,
          type: body.type ?? 'balance',
          payer: client?.organisation || client?.name || '',
          payerEmail: client?.email || '',
          amount: body.amount,
          invoiceDate: paidDate,
          paidDate,
          method: body.method,
          notes: noteParts.join(' · '),
        }) as unknown as OpsPayment;
        rec.create('payments', payment);
        logJobActivity(store, job.id, `${ACTOR_LABEL} recorded ${formatGbp(body.amount, true)} ${body.method.replace('_', ' ')} payment`);
        return { result: opsPaymentView(payment), summary: `Recorded ${formatGbp(body.amount, true)} on ${job.title}`, warnings };
      }),
    );
    return { status: 201, data: result.result, audit_id: result.auditId, warnings: result.warnings };
  }

  if (body.type) throw badRequest('type only applies to Ops job payments.');
  const result = await commitBookings(meta(principal, 'record_payment', body.reason), (bookings, rec) => {
    const booking = findGuestBooking(bookings, body.booking_id);
    rec.track('bookings', booking);
    const warnings: string[] = [];
    const balance = Math.max(0, booking.remainingBalance || 0);
    if (body.amount > balance + 0.01) warnings.push(`This is more than the ${formatGbp(balance, true)} balance due.`);
    if (booking.paymentPlan === 'instalment' && booking.stripeSubscriptionId) {
      warnings.push('This booking pays by Stripe instalments. The subscription was not changed; adjust it in Stripe if needed.');
    }
    const payment: ManualBookingPayment = {
      id: `mpay_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
      amount: body.amount,
      method: body.method,
      paidDate,
      reference: body.reference ?? '',
      note: body.note ?? '',
      createdBy: ACTOR,
      createdAt: new Date().toISOString(),
    };
    booking.manualPayments = [...(booking.manualPayments || []), payment];
    booking.remainingBalance = Math.round(Math.max(0, balance - body.amount) * 100) / 100;
    booking.autoMailHold = {
      since: new Date().toISOString(),
      reason: `${ACTOR_LABEL} recorded a ${formatGbp(body.amount, true)} payment: ${body.reason}`,
      by: ACTOR_LABEL,
    };
    warnings.push('Automatic guest emails are on hold for this booking until someone clears the hold in the Studio.');
    booking.updatedAt = new Date().toISOString();
    return {
      result: guestPaymentViews(booking).find((row) => row.id === payment.id)!,
      summary: `Recorded ${formatGbp(body.amount, true)} on booking ${booking.bookingRef}`,
      warnings,
    };
  });
  return { status: 201, data: result.result, audit_id: result.auditId, warnings: result.warnings };
}

// ---------- feature requests ----------

export async function createFeatureRequest(principal: ApiPrincipal, body: CreateFeatureRequestBody) {
  const result = await commitFeatureRequests(meta(principal, 'submit_feature_request', body.reason), (requests, rec) => {
    const warnings: string[] = [];
    const sameTitle = requests.find(
      (entry) => entry.title.toLowerCase() === body.title.toLowerCase() && entry.status !== 'done' && entry.status !== 'declined',
    );
    if (sameTitle) warnings.push(`${sameTitle.id} already has this title. Consider commenting on it instead.`);
    const now = new Date().toISOString();
    const request: FeatureRequest = {
      id: nextFeatureRequestId(requests),
      createdAt: now,
      updatedAt: now,
      title: body.title,
      problem: body.problem,
      proposal: body.proposal,
      area: body.area,
      kind: body.kind,
      priority: body.priority,
      submittedBy: principal.keyId,
      source: 'claude_mcp',
      workPlan: [],
      status: 'new',
      comments: [],
      statusHistory: [],
    };
    requests.push(request);
    rec.create('featureRequests', request);
    return { result: request, summary: `Feature request ${request.id}: ${request.title}`, warnings };
  });
  return { status: 201, data: featureRequestView(result.result), audit_id: result.auditId, warnings: result.warnings };
}

export async function commentOnFeatureRequest(principal: ApiPrincipal, id: string, body: FeatureRequestCommentBody) {
  const result = await commitFeatureRequests(meta(principal, 'comment_on_feature_request', body.reason), (requests, rec) => {
    const request = requests.find((entry) => entry.id === id);
    if (!request) throw notFound('Feature request');
    rec.track('featureRequests', request);
    const now = new Date().toISOString();
    request.comments = [...request.comments, { at: now, author: `${ACTOR_LABEL} (${principal.keyId})`, text: body.text }];
    request.updatedAt = now;
    return { result: request, summary: `Comment on ${request.id}: ${request.title}` };
  });
  return { status: 201, data: featureRequestView(result.result), audit_id: result.auditId, warnings: result.warnings };
}
