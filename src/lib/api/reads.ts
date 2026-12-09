import type { BookingRecord } from '../booking';
import { getAllBookings } from '../booking-store';
import { getFeatureRequests } from '../feature-request-store';
import { normalizeGuestEmail } from '../guest-store';
import { demandByDay, demandSources, inventoryRows, jobWindow, todayIso } from '../ops-metrics';
import { getOpsStore } from '../ops-store';
import { LIVE_STAGES, type OpsJob, type OpsStore } from '../ops-types';
import { notFound } from './errors';
import { inList, overlapsRange, paginate, updatedSince, type Page } from './query';
import type { BookingsQuery, EnquiriesQuery, EventsQuery, FeatureRequestsQuery, KitQuery, PaymentsQuery } from './schemas';
import {
  allocationView,
  clientView,
  eventView,
  featureRequestView,
  type FeatureRequestView,
  guestBookingView,
  guestPaymentViews,
  jobView,
  opsPaymentView,
  type BookingView,
  type CustomerView,
  type PaymentView,
} from './views';

export const BOOKING_STAGES = ['confirmed', 'closed'] as const;
export const ENQUIRY_STAGES = ['enquiry', 'quote', 'agreement_sent'] as const;
const EVENT_TYPES = new Set(['wedding', 'event', 'festival', 'corporate']);

export function isJobId(id: string): boolean {
  return /^job[_-][A-Za-z0-9_-]+$/.test(id);
}

async function loadAll(): Promise<{ store: OpsStore; bookings: BookingRecord[] }> {
  const [store, bookings] = await Promise.all([getOpsStore(), getAllBookings()]);
  return { store, bookings };
}

function byStartThenId(a: BookingView, b: BookingView): number {
  const sa = a.start_date || '9999-12-31';
  const sb = b.start_date || '9999-12-31';
  return sa === sb ? a.id.localeCompare(b.id) : sa.localeCompare(sb);
}

export async function listBookings(query: BookingsQuery): Promise<Page<BookingView>> {
  const { store, bookings } = await loadAll();
  const wantsLost = query.status?.some((status) => status === 'lost' || status === 'cancelled');
  const jobStages = new Set<string>([...BOOKING_STAGES, ...(wantsLost ? ['lost'] : [])]);
  const views: BookingView[] = [];
  if (query.kind !== 'job') {
    for (const booking of bookings) views.push(guestBookingView(booking));
  }
  if (query.kind !== 'guest') {
    for (const job of store.jobs) if (jobStages.has(job.stage)) views.push(jobView(store, job, bookings));
  }
  const statuses = query.status?.flatMap((status) => (status === 'cancelled' ? ['cancelled', 'lost'] : [status]));
  const filtered = views
    .filter((view) => inList(view.status, statuses))
    .filter((view) => inList(view.type, query.type))
    .filter((view) => overlapsRange(view.start_date || '', view.end_date || '', query.from, query.to))
    .filter((view) => updatedSince(view.updated_at || undefined, query.updated_since))
    .sort(byStartThenId);
  return paginate(filtered, query);
}

/** Any guest booking ref or Ops job id (enquiries included). */
export async function getBooking(id: string): Promise<BookingView> {
  const { store, bookings } = await loadAll();
  if (isJobId(id)) {
    const job = store.jobs.find((entry) => entry.id === id);
    if (job) return jobView(store, job, bookings);
  } else {
    const booking = bookings.find((entry) => entry.bookingRef === id);
    if (booking) return guestBookingView(booking);
  }
  throw notFound('Booking');
}

export async function listEnquiries(query: EnquiriesQuery): Promise<Page<BookingView>> {
  const { store, bookings } = await loadAll();
  const statuses = query.status ?? [...ENQUIRY_STAGES];
  const filtered = store.jobs
    .filter((job) => statuses.includes(job.stage))
    .filter((job) => inList(job.type, query.type))
    .filter((job) => overlapsRange(job.arrivalDate, job.departureDate, query.from, query.to))
    .filter((job) => updatedSince(job.updatedAt, query.updated_since))
    .map((job) => jobView(store, job, bookings))
    .sort((a, b) => (b.enquiry_date || '').localeCompare(a.enquiry_date || '') || a.id.localeCompare(b.id));
  return paginate(filtered, query);
}

/** Ops client id, or a guest email. Returns name, email and phone only. */
export async function getCustomer(id: string): Promise<CustomerView> {
  const { store, bookings } = await loadAll();
  const byId = store.clients.find((client) => client.id === id);
  if (byId) return clientView(byId);
  if (id.includes('@')) {
    const email = normalizeGuestEmail(id);
    const client = store.clients.find((entry) => normalizeGuestEmail(entry.email || '') === email);
    if (client) return clientView(client);
    const booking = bookings.find((entry) => normalizeGuestEmail(entry.customerEmail || '') === email);
    if (booking) {
      return { id: email, name: booking.customerName || '', email, phone: booking.customerPhone || null };
    }
  }
  throw notFound('Customer');
}

export async function kitAvailability(query: KitQuery) {
  const { store, bookings } = await loadAll();
  const rows = inventoryRows(store, bookings);
  const windowFrom = query.from || (query.to ? query.to : undefined);
  const windowTo = query.to || query.from;
  const peaks = new Map<string, { peak: number; date: string }>();
  if (windowFrom && windowTo) {
    const byDay = demandByDay(demandSources(store, bookings, LIVE_STAGES), windowFrom, windowTo);
    for (const [itemId, days] of byDay) {
      let peak = 0;
      let date = '';
      for (const [day, qty] of days) {
        if (qty > peak) {
          peak = qty;
          date = day;
        }
      }
      peaks.set(itemId, { peak, date });
    }
  }
  const items = rows
    .filter((row) => !query.category || row.item.category.toLowerCase() === query.category.toLowerCase())
    .filter((row) => !query.location || row.item.location.toLowerCase().includes(query.location.toLowerCase()))
    .map((row) => {
      const peak = peaks.get(row.item.id);
      const usable = row.usable;
      return {
        id: row.item.id,
        name: row.item.name,
        sku: row.item.sku || null,
        category: row.item.category,
        location: row.item.location || null,
        condition: row.item.condition || null,
        status:
          usable == null ? 'not_counted' : (row.available ?? 0) <= 0 ? 'fully_allocated' : 'available',
        owned: row.owned,
        usable,
        in_repair: row.inRepair,
        out_now: row.assetOut,
        allocated_open: row.allocatedOpen,
        available_today: row.available,
        serialized: row.serialized,
        window:
          windowFrom && windowTo
            ? {
                from: windowFrom,
                to: windowTo,
                peak_demand: peak?.peak ?? 0,
                peak_date: peak?.date || null,
                available: usable == null ? null : usable - (peak?.peak ?? 0),
              }
            : null,
      };
    });
  const allocations = store.allocations
    .filter((allocation) => !query.booking_id || allocation.jobId === query.booking_id)
    .filter((allocation) => !query.provisional || String(Boolean(allocation.provisional)) === query.provisional)
    .map((allocation) => allocationView(store, allocation));
  const page = paginate(items, query);
  return { ...page, allocations, as_of: todayIso() };
}

export async function listPayments(query: PaymentsQuery): Promise<Page<PaymentView>> {
  const { store, bookings } = await loadAll();
  const rows: PaymentView[] = [
    ...store.payments.map(opsPaymentView),
    ...bookings.flatMap(guestPaymentViews),
  ];
  const filtered = rows
    .filter((row) => !query.source || row.source === query.source)
    .filter((row) => !query.booking_id || row.booking_id === query.booking_id)
    .filter((row) => inList(row.status, query.status))
    .filter((row) => overlapsRange(row.date || row.due_date || '', row.date || row.due_date || '', query.from, query.to))
    .filter((row) => updatedSince(row.updated_at || undefined, query.updated_since))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.id.localeCompare(b.id));
  return paginate(filtered, query);
}

function isEventJob(job: OpsJob): boolean {
  return EVENT_TYPES.has(job.type) || Boolean(job.eventSlug || job.weddingSite);
}

export async function listEvents(query: EventsQuery) {
  const { store, bookings } = await loadAll();
  const filtered = store.jobs
    .filter(isEventJob)
    .filter((job) => inList(job.stage, query.status ?? (LIVE_STAGES as string[])))
    .filter((job) => inList(job.type, query.type))
    .filter((job) => {
      const window = jobWindow(job);
      return overlapsRange(window?.start || '', window?.end || '', query.from, query.to);
    })
    .filter((job) => updatedSince(job.updatedAt, query.updated_since))
    .sort((a, b) => (a.arrivalDate || '9999').localeCompare(b.arrivalDate || '9999') || a.id.localeCompare(b.id))
    .map((job) => eventView(store, job, bookings));
  return paginate(filtered, query);
}

export async function listFeatureRequests(query: FeatureRequestsQuery): Promise<Page<FeatureRequestView>> {
  const needle = query.q?.toLowerCase();
  const filtered = (await getFeatureRequests())
    .filter((request) => inList(request.status, query.status))
    .filter((request) => inList(request.area, query.area))
    .filter((request) => !needle || `${request.title}\n${request.problem}\n${request.proposal}`.toLowerCase().includes(needle))
    .map(featureRequestView);
  return paginate(filtered, query);
}
