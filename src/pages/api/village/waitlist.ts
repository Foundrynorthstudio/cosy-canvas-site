import type { APIRoute } from 'astro';
import { z } from 'zod';
import { json } from '../../../lib/api/errors';
import { clientIp, PUBLIC_FORM_LIMITER, publicRateLimitOk } from '../../../lib/public-rate-limit';
import { addVillageWaitlist } from '../../../lib/village-store';

const waitlistSchema = z.strictObject({
  slug: z.string().trim().min(1).max(60),
  name: z.string().trim().min(2, 'Please add your name.').max(100),
  email: z.string().trim().toLowerCase().email('Please check your email address.').max(200),
  phone: z.string().trim().max(30).optional().default(''),
  guests: z.coerce.number().int().min(1).max(6).default(2),
  notes: z.string().trim().max(400).optional().default(''),
});

export const POST: APIRoute = async ({ request }) => {
  if (!(await publicRateLimitOk(PUBLIC_FORM_LIMITER, `waitlist:${clientIp(request)}`))) {
    return json({ error: { code: 'rate_limited', message: 'Too many requests. Please try again shortly.' } }, 429);
  }
  const parsed = waitlistSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: { code: 'invalid_request', message: parsed.error.issues[0]?.message || 'Please check the form.' } }, 400);
  }
  const { slug, ...entry } = parsed.data;
  const saved = await addVillageWaitlist(slug, entry);
  if (!saved) return json({ error: { code: 'not_found', message: 'Village not found.' } }, 404);
  return json({ ok: true, id: saved.id }, 201);
};
