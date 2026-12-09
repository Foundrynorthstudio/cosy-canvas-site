import { deriveBookingStatus, type BookingRecord } from '../booking';
import { bookingFleetDemand } from '../booking-ops-calendar';
import type { FeatureRequest } from '../feature-request-store';
import {
  jobAllocationSummary,
  jobFinancials,
  linkedGuestBookings,
  paymentStatus,
} from '../ops-metrics';
import type { OpsClient, OpsJob, OpsKitAllocation, OpsPayment, OpsStore } from '../ops-types';
import { isRatRaceBooking } from '../rat-race';
import { isoDateOrNull, isoTimestamp } from './query';

const round2 = (value: number) => Math.round((Number(value) || 0) * 100) / 100;

export interface CustomerView {
  id: string | null;
  name: string;
  email: string | null;
  phone: string | null;
}

export interface BookingView {
  id: string;
  kind: 'guest' | 'job';
  reference: string;
  title: string;
  type: string;
  status: string;
  customer: CustomerView;
  start_date: string | null;
  end_date: string | null;
  setup_date: string | null;
  takedown_date: string | null;
  nights: number | null;
  guests: number;
  tents: number;
  site: {
    venue: string | null;
    postcode: string | null;
    what3words: string | null;
    campsite_location: string | null;
    pitch_detail: string | null;
    access_notes: string | null;
  };
  totals: { currency: 'GBP'; total: number; paid: number; balance_due: number };
  balance_due_date: string | null;
  agreement_signed: boolean;
  agreement_signed_at: string | null;
  next_step: string | null;
  notes: string | null;
  source: string | null;
  source_email_url: string | null;
  enquiry_date: string | null;
  event_slug: string | null;
  auto_email_hold: { since: string | null; reason: string; by: string } | null;
  created_at: string | null;
  updated_at: string | null;
}

const orNull = (value: string | undefined | null) => (value && String(value).trim() ? String(value) : null);

export function clientView(client: OpsClient | undefined): CustomerView {
  return {
    id: client?.id ?? null,
    name: client?.name || client?.organisation || '',
    email: orNull(client?.email),
    phone: orNull(client?.phone),
  };
}

export function guestBookingType(booking: BookingRecord): string {
  return booking.eventSlug || isRatRaceBooking(booking) ? 'event' : 'camping';
}

export function guestBookingView(booking: BookingRecord): BookingView {
  const fleet = bookingFleetDemand(booking);
  const total = round2(booking.totalRentalPrice);
  const balance = round2(Math.max(0, booking.remainingBalance || 0));
  return {
    id: booking.bookingRef,
    kind: 'guest',
    reference: booking.bookingRef,
    title: `${booking.customerName || 'Guest'} · ${booking.campsiteLocation || 'Stay'}`,
    type: guestBookingType(booking),
    status: deriveBookingStatus(booking),
    customer: {
      id: booking.customerEmail ? booking.customerEmail.trim().toLowerCase() : null,
      name: booking.customerName || '',
      email: orNull(booking.customerEmail),
      phone: orNull(booking.customerPhone),
    },
    start_date: isoDateOrNull(booking.checkinDate),
    end_date: isoDateOrNull(booking.checkoutDate),
    setup_date: null,
    takedown_date: null,
    nights: booking.nights ?? null,
    guests: booking.guests || 0,
    tents: fleet.tents4 + fleet.tents5 + fleet.tents6,
    site: {
      venue: null,
      postcode: null,
      what3words: orNull(booking.logistics?.pitchW3w),
      campsite_location: orNull(booking.campsiteLocation),
      pitch_detail: orNull(booking.logistics?.pitchDetail),
      access_notes: orNull(booking.logistics?.accessNotes),
    },
    totals: { currency: 'GBP', total, paid: round2(Math.max(0, total - balance)), balance_due: balance },
    balance_due_date: isoDateOrNull(booking.balanceDueDate),
    agreement_signed: Boolean(booking.agreementSigned || booking.cancellationTermsAgreedAt),
    agreement_signed_at: isoDateOrNull(booking.agreementSignedAt) ?? isoTimestamp(booking.cancellationTermsAgreedAt),
    next_step: orNull(booking.nextStep),
    notes: orNull([booking.specialRequests && `Guest requests: ${booking.specialRequests}`, booking.internalNotes].filter(Boolean).join('\n')),
    source: 'website',
    source_email_url: null,
    enquiry_date: null,
    event_slug: orNull(booking.eventSlug),
    auto_email_hold: booking.autoMailHold
      ? { since: isoTimestamp(booking.autoMailHold.since), reason: booking.autoMailHold.reason, by: booking.autoMailHold.by }
      : null,
    created_at: isoTimestamp(booking.createdAt),
    updated_at: isoTimestamp(booking.updatedAt),
  };
}

export function jobView(store: OpsStore, job: OpsJob, bookings: BookingRecord[]): BookingView {
  const fin = jobFinancials(store, job, bookings);
  const client = store.clients.find((entry) => entry.id === job.clientId);
  return {
    id: job.id,
    kind: 'job',
    reference: job.id,
    title: job.title,
    type: job.type,
    status: job.stage,
    customer: clientView(client),
    start_date: isoDateOrNull(job.arrivalDate),
    end_date: isoDateOrNull(job.departureDate),
    setup_date: isoDateOrNull(job.setupDate),
    takedown_date: isoDateOrNull(job.takedownDate),
    nights: fin.nights || null,
    guests: job.guests || 0,
    tents: fin.tents,
    site: {
      venue: orNull(job.venue),
      postcode: orNull(job.postcode),
      what3words: orNull(job.what3words),
      campsite_location: null,
      pitch_detail: null,
      access_notes: orNull(job.venueRules),
    },
    totals: { currency: 'GBP', total: fin.quoteTotal, paid: fin.paidToDate, balance_due: fin.stillToCollect },
    balance_due_date: isoDateOrNull(fin.balanceDueDate),
    agreement_signed: job.agreementSigned,
    agreement_signed_at: isoDateOrNull(job.agreementSignedAt),
    next_step: orNull(job.nextStepNote),
    notes: orNull(job.notes),
    source: orNull(job.source),
    source_email_url: orNull(job.sourceEmailUrl),
    enquiry_date: isoDateOrNull(job.enquiryDate),
    event_slug: orNull(job.eventSlug || job.weddingSite?.slug),
    auto_email_hold: null,
    created_at: isoTimestamp(job.createdAt),
    updated_at: isoTimestamp(job.updatedAt),
  };
}

export interface PaymentView {
  id: string;
  source: 'ops' | 'guest_stripe' | 'guest_manual';
  booking_id: string;
  invoice_no: string | null;
  type: string;
  amount: number;
  currency: 'GBP';
  status: string;
  date: string | null;
  due_date: string | null;
  paid_date: string | null;
  method: string | null;
  stripe_reference: string | null;
  reference: string | null;
  updated_at: string | null;
}

export function opsPaymentView(payment: OpsPayment): PaymentView {
  return {
    id: payment.id,
    source: 'ops',
    booking_id: payment.jobId,
    invoice_no: orNull(payment.invoiceNo),
    type: payment.type,
    amount: round2(payment.amount),
    currency: 'GBP',
    status: paymentStatus(payment),
    date: isoDateOrNull(payment.paidDate) ?? isoDateOrNull(payment.invoiceDate),
    due_date: isoDateOrNull(payment.dueDate),
    paid_date: isoDateOrNull(payment.paidDate),
    method: orNull(payment.method),
    stripe_reference: orNull(payment.stripeInvoiceId || payment.stripePaymentLinkId),
    reference: null,
    updated_at: isoTimestamp(payment.updatedAt),
  };
}

/** Stripe-captured money on a guest booking plus any manual (non-Stripe) payments. Never includes card data. */
export function guestPaymentViews(booking: BookingRecord): PaymentView[] {
  const rows: PaymentView[] = [];
  const created = isoTimestamp(booking.createdAt);
  if ((booking.totalPaidToday || 0) > 0) {
    rows.push({
      id: `${booking.bookingRef}:stripe`,
      source: 'guest_stripe',
      booking_id: booking.bookingRef,
      invoice_no: null,
      type: booking.paymentPlan === 'instalment' ? 'instalment' : booking.remainingBalance > 0 ? 'deposit' : 'full',
      amount: round2(booking.totalPaidToday),
      currency: 'GBP',
      status: 'paid',
      date: created ? created.slice(0, 10) : null,
      due_date: null,
      paid_date: created ? created.slice(0, 10) : null,
      method: 'stripe',
      stripe_reference: orNull(booking.stripePaymentIntentId || booking.stripeSessionId || booking.stripeSubscriptionId),
      reference: null,
      updated_at: isoTimestamp(booking.updatedAt),
    });
  }
  if ((booking.amountRefunded || 0) > 0) {
    rows.push({
      id: `${booking.bookingRef}:refund`,
      source: 'guest_stripe',
      booking_id: booking.bookingRef,
      invoice_no: null,
      type: 'refund',
      amount: round2(booking.amountRefunded),
      currency: 'GBP',
      status: 'refunded',
      date: null,
      due_date: null,
      paid_date: null,
      method: 'stripe',
      stripe_reference: orNull(booking.stripePaymentIntentId),
      reference: null,
      updated_at: isoTimestamp(booking.updatedAt),
    });
  }
  for (const payment of booking.manualPayments || []) {
    rows.push({
      id: payment.id,
      source: 'guest_manual',
      booking_id: booking.bookingRef,
      invoice_no: null,
      type: 'manual',
      amount: round2(payment.amount),
      currency: 'GBP',
      status: 'paid',
      date: isoDateOrNull(payment.paidDate),
      due_date: null,
      paid_date: isoDateOrNull(payment.paidDate),
      method: payment.method,
      stripe_reference: null,
      reference: orNull(payment.reference),
      updated_at: isoTimestamp(payment.createdAt),
    });
  }
  return rows;
}

export interface AllocationView {
  id: string;
  booking_id: string;
  item_id: string;
  item_name: string | null;
  qty: number;
  provisional: boolean;
  packed: boolean;
  returned: boolean;
  notes: string | null;
  created_by: string | null;
}

export function allocationView(store: OpsStore, allocation: OpsKitAllocation): AllocationView {
  return {
    id: allocation.id,
    booking_id: allocation.jobId,
    item_id: allocation.itemId,
    item_name: store.inventory.find((item) => item.id === allocation.itemId)?.name ?? null,
    qty: allocation.qty,
    provisional: Boolean(allocation.provisional),
    packed: allocation.packed,
    returned: allocation.returned,
    notes: orNull(allocation.notes),
    created_by: orNull(allocation.createdBy),
  };
}

export function eventView(store: OpsStore, job: OpsJob, bookings: BookingRecord[]) {
  const summary = jobAllocationSummary(store, job, bookings);
  const linked = linkedGuestBookings(job, bookings);
  const bookedBySize = { '4m': 0, '5m': 0, '6m': 0 };
  for (const booking of linked) {
    const fleet = bookingFleetDemand(booking);
    bookedBySize['4m'] += fleet.tents4;
    bookedBySize['5m'] += fleet.tents5;
    bookedBySize['6m'] += fleet.tents6;
  }
  const site = job.weddingSite;
  const capsBySize = site ? { '4m': site.caps4, '5m': site.caps5, '6m': site.caps6 } : null;
  const capacity = capsBySize && capsBySize['4m'] + capsBySize['5m'] + capsBySize['6m'] > 0
    ? capsBySize['4m'] + capsBySize['5m'] + capsBySize['6m']
    : summary.allocatedTents;
  return {
    id: job.id,
    title: job.title,
    type: job.type,
    status: job.stage,
    start_date: isoDateOrNull(job.arrivalDate),
    end_date: isoDateOrNull(job.departureDate),
    venue: orNull(job.venue),
    event_slug: orNull(summary.linkedSlug),
    page_url: orNull(site?.externalUrl),
    page_status: site?.status ?? null,
    bookings_close: isoDateOrNull(site?.bookingsClose || job.releaseDate),
    capacity: {
      tents_capacity: capacity,
      tents_booked: summary.bookedTents,
      tents_remaining: Math.max(0, capacity - summary.bookedTents),
      over_by: capacity > 0 && summary.bookedTents > capacity ? summary.bookedTents - capacity : 0,
      caps_by_size: capsBySize,
      booked_by_size: bookedBySize,
      released: summary.released,
    },
    linked_guest_bookings: linked.length,
    updated_at: isoTimestamp(job.updatedAt),
  };
}

export function featureRequestView(request: FeatureRequest) {
  return {
    id: request.id,
    title: request.title,
    problem: request.problem,
    proposal: request.proposal,
    area: request.area,
    kind: request.kind,
    priority: request.priority,
    status: request.status,
    submitted_by: request.submittedBy,
    created_at: isoTimestamp(request.createdAt),
    updated_at: isoTimestamp(request.updatedAt),
    comments: request.comments.map((comment) => ({ at: isoTimestamp(comment.at), author: comment.author, text: comment.text })),
    status_history: request.statusHistory.map((change) => ({
      at: isoTimestamp(change.at),
      by: change.by,
      from: change.from,
      to: change.to,
      note: change.note ?? null,
    })),
  };
}
export type FeatureRequestView = ReturnType<typeof featureRequestView>;
