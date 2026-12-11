import type { APIRoute } from 'astro';
import type { BookingRecord } from '../../../../lib/booking';
import { deleteBooking, updateBooking } from '../../../../lib/booking-store';

export const PUT: APIRoute = async ({ params, request }) => {
  const ref = params.ref;
  if (!ref) return new Response(JSON.stringify({ error: 'Missing ref' }), { status: 400 });

  const data = await request.json();
  const patch: Partial<BookingRecord> = {};

  const textKeys = [
    'customerName',
    'customerEmail',
    'customerPhone',
    'customerAddress',
    'campsiteLocation',
    'specialRequests',
    'internalNotes',
    'checkinDate',
    'checkoutDate',
    'tentType',
    'beddingTier',
    'fulfillment',
    'balanceDueDate',
    'dietaryNotes',
    'crewNote',
    'pitchPhotoUrl',
  ] as const;
  for (const key of textKeys) {
    if (key in data) patch[key] = String(data[key] ?? '');
  }
  const VALID_STAGES = new Set(['confirmed', 'checkin_done', 'packed', 'en_route', 'pitched', 'depot_ready']);
  if (typeof data.setupStage === 'string' && VALID_STAGES.has(data.setupStage)) {
    patch.setupStage = data.setupStage as BookingRecord['setupStage'];
    patch.setupUpdatedAt = new Date().toISOString();
  }
  if ('nights' in data) patch.nights = Number(data.nights) || undefined;
  if ('guests' in data) patch.guests = Number(data.guests) || undefined;
  if ('remainingBalance' in data && Number.isFinite(Number(data.remainingBalance))) {
    patch.remainingBalance = Number(data.remainingBalance);
  }
  if (data.logistics) {
    patch.logistics = {
      pitchDetail: String(data.logistics.pitchDetail ?? ''),
      pitchW3w: String(data.logistics.pitchW3w ?? ''),
      accessNotes: String(data.logistics.accessNotes ?? ''),
    };
  }
  if (data.concierge && typeof data.concierge === 'object') {
    const requested = Boolean(data.concierge.requested);
    const amountRaw = Number(data.concierge.amountCharged);
    patch.conciergeRequested = requested;
    patch.concierge = {
      requested,
      orderNotes: String(data.concierge.orderNotes ?? ''),
      amountCharged: Number.isFinite(amountRaw) && amountRaw >= 0 ? Number(amountRaw.toFixed(2)) : 0,
      paid: Boolean(data.concierge.paid),
    };
  }

  if (data.clearAutoMailHold === true) patch.autoMailHold = null;

  const booking = await updateBooking(ref, patch);
  if (!booking) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  return new Response(JSON.stringify({ booking }), { headers: { 'Content-Type': 'application/json' } });
};

export const DELETE: APIRoute = async ({ params }) => {
  const ref = params.ref;
  if (!ref) return new Response(JSON.stringify({ error: 'Missing ref' }), { status: 400 });

  const deleted = await deleteBooking(ref);
  if (!deleted) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  return new Response(JSON.stringify({ ok: true, bookingRef: ref }), {
    headers: { 'Content-Type': 'application/json' },
  });
};
