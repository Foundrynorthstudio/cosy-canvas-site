import type { APIRoute } from 'astro';
import { z } from 'zod';
import { json } from '../../../lib/api/errors';
import { getBookingByRef } from '../../../lib/booking-store';
import { normalizeGuestEmail } from '../../../lib/guest-store';
import { claimRebookCredit } from '../../../lib/referrals';
import { clientIp, PUBLIC_FORM_LIMITER, publicRateLimitOk } from '../../../lib/public-rate-limit';

/** Tent QR card: booking ref + email proves the stay and issues the rebook credit (once per booking). */
const claimSchema = z.strictObject({
  bookingRef: z.string().trim().min(3).max(40),
  email: z.string().trim().toLowerCase().email().max(200),
  /** false = only confirm the booking (wedding photo page). No credit is issued. */
  claimCredit: z.boolean().optional().default(true),
});

export const POST: APIRoute = async ({ request }) => {
  if (!(await publicRateLimitOk(PUBLIC_FORM_LIMITER, `claim:${clientIp(request)}`))) {
    return json({ error: { code: 'rate_limited', message: 'Too many attempts. Please try again in a few minutes.' } }, 429);
  }
  const parsed = claimSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: { code: 'invalid_request', message: 'Please enter your booking reference and email.' } }, 400);
  }
  if (!parsed.data.claimCredit) {
    const booking = await getBookingByRef(parsed.data.bookingRef.toUpperCase());
    if (!booking || normalizeGuestEmail(booking.customerEmail || '') !== normalizeGuestEmail(parsed.data.email)) {
      return json({ error: { code: 'not_found', message: "We couldn't match that booking reference and email. Check the confirmation email and try again." } }, 404);
    }
    return json({ data: { verified: true } });
  }

  const result = await claimRebookCredit(parsed.data.bookingRef, parsed.data.email);
  // Same message for both failures, so the page cannot be used to check which bookings exist.
  if (!result.ok) {
    return json({ error: { code: 'not_found', message: "We couldn't match that booking reference and email. Check the confirmation email and try again." } }, 404);
  }
  return json({
    data: {
      alreadyClaimed: result.alreadyClaimed,
      referralCode: result.referralCode,
      balanceGbp: result.balanceGbp,
      rebookCreditGbp: result.rebookCreditGbp,
    },
  });
};
