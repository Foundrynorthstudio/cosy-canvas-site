import type { APIRoute } from 'astro';
import { getBookingByRef } from '../../../../lib/booking-store';
import { availableTripAddons, verifyGuestPortalToken } from '../../../../lib/guest-portal';
import { sessionFromCookies } from '../../../../lib/studio-access';
import { getPricingSettings } from '../../../../lib/pricing-settings';
import { getStripeAsync } from '../../../../lib/stripe-client';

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
    return json({ error: 'Invalid JSON.' }, 400);
  }

  const booking = await getBookingByRef(ref);
  if (!booking) return json({ error: 'Booking not found.' }, 404);

  const token = typeof body.token === 'string' ? body.token : '';
  const studioSession = await sessionFromCookies(cookies);
  const authorized =
    (studioSession && studioSession.role === 'admin') ||
    (await verifyGuestPortalToken(booking.bookingRef, booking.customerEmail, token));

  if (!authorized) return json({ error: 'Invalid guest portal link.' }, 403);

  const addonId = typeof body.addonId === 'string' ? body.addonId : '';
  const pricing = await getPricingSettings();
  const option = availableTripAddons(booking, pricing).find((a) => a.id === addonId);
  if (!option) return json({ error: 'Unknown stay upgrade.' }, 400);
  if (option.alreadyIncluded) return json({ error: 'This upgrade is already included on your booking.' }, 409);

  const stripe = await getStripeAsync();
  if (!stripe) {
    return json({ error: 'Online card payments are currently offline — message us on WhatsApp and we’ll add this to your tent!' }, 503);
  }

  const origin = new URL(request.url).origin;
  const returnBase = `${origin}/trip/${encodeURIComponent(booking.bookingRef)}?token=${encodeURIComponent(token)}`;

  const checkout = await stripe.checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'],
    customer_email: booking.customerEmail || undefined,
    line_items: [
      {
        price_data: {
          currency: 'gbp',
          unit_amount: Math.round(option.price * 100),
          product_data: {
            name: `${option.title} · ${booking.bookingRef}`,
            description: option.tagline,
          },
        },
        quantity: 1,
      },
    ],
    metadata: {
      type: 'addon',
      bookingRef: booking.bookingRef,
      addonId: option.id,
      addonTitle: option.title,
      addonPrice: String(option.price),
    },
    success_url: `${returnBase}&addon_added=${encodeURIComponent(option.id)}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: returnBase,
  });

  return json({ url: checkout.url });
};
