import type { APIRoute } from 'astro';
import { getAllBookings } from '../../../lib/booking-store';
import { guestPortalPath } from '../../../lib/guest-portal';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const POST: APIRoute = async ({ request }) => {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Please enter your booking reference and email.' }, 400);
  }

  const refInput = typeof body.bookingRef === 'string' ? body.bookingRef.trim().toUpperCase() : '';
  const emailInput = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';

  if (!refInput || !emailInput) {
    return json({ error: 'Enter both your booking reference (e.g. CC-2026-...) and email address.' }, 400);
  }

  const bookings = await getAllBookings();
  const match = bookings.find(
    (b) =>
      b.bookingRef.trim().toUpperCase() === refInput &&
      b.customerEmail.trim().toLowerCase() === emailInput,
  );

  if (!match) {
    return json(
      { error: 'We couldn’t match that booking reference and email. Check your confirmation email or WhatsApp our Falkirk team.' },
      404,
    );
  }

  const url = await guestPortalPath(match);
  return json({ url, bookingRef: match.bookingRef });
};
