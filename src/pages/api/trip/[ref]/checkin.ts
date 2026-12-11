import type { APIRoute } from 'astro';
import { resolveBookingConcierge, type BookingRecord, type GuestCheckinState } from '../../../../lib/booking';
import { getBookingByRef, updateBooking } from '../../../../lib/booking-store';
import { checkinCompletionCount, verifyGuestPortalToken } from '../../../../lib/guest-portal';
import { sessionFromCookies } from '../../../../lib/studio-access';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const POST: APIRoute = async ({ params, request, cookies }) => {
  const ref = (params.ref || '').trim();
  if (!ref) return json({ error: 'Missing booking reference.' }, 400);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  const booking = await getBookingByRef(ref);
  if (!booking) return json({ error: 'Booking not found.' }, 404);

  const suppliedToken =
    typeof body.token === 'string' ? body.token : new URL(request.url).searchParams.get('token');
  const studioSession = await sessionFromCookies(cookies);
  const authorized =
    (studioSession && studioSession.role === 'admin') ||
    (await verifyGuestPortalToken(booking.bookingRef, booking.customerEmail, suppliedToken));

  if (!authorized) return json({ error: 'Your guest link has expired or is invalid.' }, 403);

  const prev: GuestCheckinState = booking.checkin || {};
  const nextCheckin: GuestCheckinState = {
    ...prev,
    updatedAt: new Date().toISOString(),
  };

  if (Array.isArray(body.guestNames)) {
    nextCheckin.guestNames = body.guestNames
      .map((n) => String(n || '').trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 12);
  }
  if (typeof body.guestsConfirmed === 'boolean') {
    nextCheckin.guestsConfirmed = body.guestsConfirmed;
  }
  if (typeof body.dietaryConfirmed === 'boolean') {
    nextCheckin.dietaryConfirmed = body.dietaryConfirmed;
  }
  if (typeof body.eta === 'string') {
    nextCheckin.eta = body.eta.trim().slice(0, 60);
  }
  if (typeof body.vehicleReg === 'string') {
    nextCheckin.vehicleReg = body.vehicleReg.trim().toUpperCase().slice(0, 20);
  }
  if (body.signTerms === true && !prev.termsSignedAt) {
    nextCheckin.termsSignedAt = new Date().toISOString();
  }

  const patch: Partial<BookingRecord> = {
    checkin: nextCheckin,
  };

  if (typeof body.dietaryNotes === 'string') {
    patch.dietaryNotes = body.dietaryNotes.trim().slice(0, 600);
    if (patch.dietaryNotes) nextCheckin.dietaryConfirmed = true;
  }

  if (typeof body.conciergeOrderNotes === 'string') {
    const existingConcierge = resolveBookingConcierge(booking);
    const notes = body.conciergeOrderNotes.trim().slice(0, 1500);
    patch.conciergeRequested = existingConcierge.requested || Boolean(notes);
    patch.concierge = {
      ...existingConcierge,
      requested: existingConcierge.requested || Boolean(notes),
      orderNotes: notes,
    };
  }

  if (body.signTerms === true) {
    patch.agreementSigned = true;
    patch.agreementSignedAt = nextCheckin.termsSignedAt;
  }

  const merged: BookingRecord = { ...booking, ...patch };
  const progress = checkinCompletionCount(merged);
  if (progress.done === progress.total && (!booking.setupStage || booking.setupStage === 'confirmed')) {
    patch.setupStage = 'checkin_done';
    patch.setupUpdatedAt = new Date().toISOString();
  }

  const updated = await updateBooking(booking.bookingRef, patch);
  return json({
    booking: updated,
    checkinProgress: updated ? checkinCompletionCount(updated) : progress,
  });
};
