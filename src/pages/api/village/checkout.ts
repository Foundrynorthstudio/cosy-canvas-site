import type { APIRoute } from 'astro';
import Stripe from 'stripe';
import { z } from 'zod';
import { json } from '../../../lib/api/errors';
import { getAllBookings } from '../../../lib/booking-store';
import { recordStartedCheckout } from '../../../lib/started-checkouts';
import { getStripeSecretKeyAsync } from '../../../lib/stripe-client';
import { calculateVillageGuestPrice, villageAvailability } from '../../../lib/village-pricing';
import { getVillageBySlug, THEME_LABELS, VILLAGE_THEMES, type VillageTheme } from '../../../lib/village-store';

const checkoutSchema = z.strictObject({
  slug: z.string().trim().min(1).max(60),
  tentSize: z.enum(['5M', '6M']),
  guests: z.coerce.number().int().min(1).max(6),
  nightPackageId: z.string().trim().min(1).max(40),
  theme: z.enum(VILLAGE_THEMES).optional().default('signature'),
  extraIds: z.array(z.string().trim().max(40)).max(2).optional().default([]),
  customerName: z.string().trim().min(2).max(100),
  customerEmail: z.string().trim().toLowerCase().email().max(200),
  customerPhone: z.string().trim().min(5).max(30),
  dietaryNotes: z.string().trim().max(400).optional().default(''),
  specialRequests: z.string().trim().max(500).optional().default(''),
  termsAccepted: z.literal(true, { error: 'Please accept the deposit hold and cancellation terms.' }),
});

/** Public guest checkout for a branded village page (/village/[slug]). */
export const POST: APIRoute = async ({ request, url }) => {
  const parsed = checkoutSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: { code: 'invalid_request', message: parsed.error.issues[0]?.message || 'Please check your booking details.' } }, 400);
  }
  const input = parsed.data;

  const village = await getVillageBySlug(input.slug);
  if (!village || village.status !== 'live') {
    return json({ error: { code: 'not_found', message: 'This village booking page is not open right now.' } }, 404);
  }

  const avail = villageAvailability(village, await getAllBookings());
  if (avail.pastDeadline) {
    return json({ error: { code: 'closed', message: 'The booking deadline for this village has passed. Join the waitlist below.' } }, 400);
  }
  if (input.tentSize === '5M' && avail.remaining5m <= 0) {
    return json({ error: { code: 'sold_out', message: 'All 5M tents are currently booked. Please join the waitlist.' } }, 400);
  }
  if (input.tentSize === '6M' && avail.remaining6m <= 0) {
    return json({ error: { code: 'sold_out', message: 'All 6M tents are currently booked. Please join the waitlist.' } }, 400);
  }

  const price = calculateVillageGuestPrice(village, {
    tentSize: input.tentSize,
    guests: input.guests,
    nightPackageId: input.nightPackageId,
    theme: input.theme as VillageTheme,
    extraIds: input.extraIds,
  });

  const stripeSecretKey = await getStripeSecretKeyAsync();
  const bookingRef = `CV-${Math.floor(100000 + Math.random() * 900000)}`;

  if (!stripeSecretKey || stripeSecretKey.startsWith('sk_test_placeholder')) {
    return json(
      {
        error: 'Stripe Secret Key is not configured.',
        isPlaceholderKey: true,
        bookingSummary: { bookingRef, totalGbp: price.totalGbp },
      },
      400,
    );
  }

  const addonsList = [
    ...(price.theme !== 'signature'
      ? [{ title: `Theme: ${THEME_LABELS[price.theme]}`, price: price.themePriceGbp }]
      : []),
    ...price.selectedExtras.map((e) => ({ title: e.title, price: e.priceGbp })),
  ];

  const combinedNotes = [
    input.dietaryNotes ? `Dietary/allergies: ${input.dietaryNotes}` : '',
    input.specialRequests || '',
    `Village: ${village.name} · Theme: ${THEME_LABELS[price.theme]}`,
  ]
    .filter(Boolean)
    .join(' · ');

  const stripe = new Stripe(stripeSecretKey);
  const session = await stripe.checkout.sessions.create({
    ui_mode: 'embedded_page',
    mode: 'payment',
    allow_promotion_codes: true,
    payment_method_types: ['card'],
    customer_email: input.customerEmail,
    line_items: [
      {
        price_data: {
          currency: 'gbp',
          product_data: {
            name: `${village.name} — ${price.tentLabel} (${price.nightLabel})`,
            description: `${price.guests} guest${price.guests === 1 ? '' : 's'} · ${THEME_LABELS[price.theme]}${price.selectedExtras.length ? ` · ${price.selectedExtras.map((e) => e.title).join(', ')}` : ''}. Refundable £${price.depositHoldGbp} card hold placed shortly before arrival.`,
          },
          unit_amount: Math.round(price.totalGbp * 100),
        },
        quantity: 1,
      },
    ],
    return_url: `${url.origin}/booking/success?session_id={CHECKOUT_SESSION_ID}`,
    metadata: {
      bookingRef,
      eventSlug: village.slug,
      customerName: input.customerName,
      customerEmail: input.customerEmail,
      customerPhone: input.customerPhone,
      campsiteLocation: `${village.venueName}${village.venuePostcode ? ` (${village.venuePostcode})` : ''}`,
      specialRequests: combinedNotes,
      dietaryNotes: input.dietaryNotes,
      checkinDate: price.checkinDate,
      checkoutDate: price.checkoutDate,
      nights: String(price.nights),
      guests: String(price.guests),
      tentType: price.tentLabel,
      beddingTier: 'Furnished village tent (bedding included)',
      beddingPrice: String(price.extraGuestPriceGbp),
      addonsList: JSON.stringify(addonsList),
      fulfillment: `Delivered & pitched at ${village.venueName}`,
      fulfillmentPrice: '0',
      totalRentalPrice: price.totalGbp.toFixed(2),
      depositPercent: '100',
      depositAmount: price.totalGbp.toFixed(2),
      securityDeposit: '0.00',
      totalPaidToday: price.totalGbp.toFixed(2),
      remainingBalance: '0.00',
      type: 'deposit',
    },
  });

  try {
    await recordStartedCheckout({
      bookingRef,
      name: input.customerName,
      email: input.customerEmail,
      phone: input.customerPhone,
      tentType: `${village.name} · ${price.tentLabel}`,
      checkinDate: price.checkinDate,
      checkoutDate: price.checkoutDate,
      campsiteLocation: village.venueName,
      depositAmount: price.totalGbp,
    });
  } catch (error) {
    console.error('[village/checkout] started checkout record failed', error);
  }

  return json({ clientSecret: session.client_secret, bookingRef, totalGbp: price.totalGbp });
};
