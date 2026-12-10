import type { APIRoute } from 'astro';
import { z } from 'zod';
import { json } from '../../../../lib/api/errors';
import { adjustGuestCredit } from '../../../../lib/referrals';
import { sessionFromCookies } from '../../../../lib/studio-access';

const body = z.strictObject({
  email: z.string().trim().toLowerCase().email().max(200),
  amountGbp: z.coerce
    .number()
    .refine((n) => Number.isFinite(n) && n !== 0 && Math.abs(n) <= 1000, 'Enter an amount between -£1,000 and £1,000 (not zero).'),
  note: z.string().trim().min(3, 'Add a short reason.').max(200),
});

/** Manual credit adjustment (admin only). Every change is written to the guest's credit ledger with a reason. */
export const POST: APIRoute = async ({ cookies, request }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: { code: 'forbidden', message: 'Admins only.' } }, 403);
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: { code: 'invalid_request', message: parsed.error.issues[0]?.message || 'Invalid credit adjustment.' } }, 400);
  }
  try {
    const profile = await adjustGuestCredit(
      parsed.data.email,
      Math.round(parsed.data.amountGbp * 100) / 100,
      parsed.data.note,
      session.name || session.email || 'Studio',
    );
    return json({ data: { email: profile.email, credits: profile.credits } });
  } catch (error: any) {
    return json({ error: { code: 'failed', message: error.message || 'Could not save the adjustment.' } }, 500);
  }
};
