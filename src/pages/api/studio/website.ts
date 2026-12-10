import type { APIRoute } from 'astro';
import { z } from 'zod';
import { json } from '../../../lib/api/errors';
import { getWebsiteSettings, saveWebsiteSettings } from '../../../lib/website-settings';
import { sessionFromCookies } from '../../../lib/studio-access';

const websiteSchema = z.strictObject({
  whatsappNumber: z
    .string()
    .trim()
    .max(20)
    .regex(/^\+?[0-9 ]*$/, 'WhatsApp number should be digits only, with the country code, e.g. 447700900000.')
    .transform((value) => value.replace(/\D/g, '')),
  googleReviewUrl: z
    .string()
    .trim()
    .max(500)
    .refine((value) => value === '' || /^https:\/\//.test(value), 'The review link must start with https://'),
  referral: z.strictObject({
    friendDiscountGbp: z.coerce.number().min(0).max(500),
    referrerCreditGbp: z.coerce.number().min(0).max(500),
    rebookCreditGbp: z.coerce.number().min(0).max(500),
    expiryMonths: z.coerce.number().int().min(1).max(36),
  }),
  pitchedLocations: z
    .array(
      z.strictObject({
        name: z.string().trim().min(2).max(80),
        area: z.string().trim().max(80),
      }),
    )
    .max(40),
});

/** Admin-only. Claude cannot change these settings. */
export const GET: APIRoute = async ({ cookies }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: { code: 'forbidden', message: 'Admins only.' } }, 403);
  return json({ data: await getWebsiteSettings() });
};

export const POST: APIRoute = async ({ cookies, request }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: { code: 'forbidden', message: 'Admins only.' } }, 403);
  const parsed = websiteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: { code: 'invalid_request', message: parsed.error.issues[0]?.message || 'Please check the form.' } }, 400);
  }
  const saved = await saveWebsiteSettings(parsed.data, session.name || session.email || 'Studio');
  return json({ data: saved });
};
