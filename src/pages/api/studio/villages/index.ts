import type { APIRoute } from 'astro';
import { z } from 'zod';
import { json } from '../../../../lib/api/errors';
import { sessionFromCookies } from '../../../../lib/studio-access';
import { buildVillageFromPreset, createVillage, listVillages, VILLAGE_PRESETS } from '../../../../lib/village-store';

const createSchema = z.strictObject({
  name: z.string().trim().min(2, 'Enter a village or couple name.').max(100),
  slug: z.string().trim().max(60).optional(),
  preset: z.enum(VILLAGE_PRESETS).default('wedding'),
  venueName: z.string().trim().min(2, 'Enter the venue name.').max(120),
  venuePostcode: z.string().trim().max(20).optional().default(''),
  venueAddress: z.string().trim().max(300).optional().default(''),
  eventStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD for start date.'),
  eventEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD for end date.'),
  organiserName: z.string().trim().max(100).optional().default(''),
  organiserEmail: z.string().trim().max(200).optional().default(''),
});

/** Admin-only Studio endpoint. */
export const GET: APIRoute = async ({ cookies }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: { code: 'forbidden', message: 'Admins only.' } }, 403);
  return json({ data: await listVillages() });
};

export const POST: APIRoute = async ({ cookies, request }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: { code: 'forbidden', message: 'Admins only.' } }, 403);
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: { code: 'invalid_request', message: parsed.error.issues[0]?.message || 'Check the form.' } }, 400);
  }
  try {
    const village = buildVillageFromPreset({
      ...parsed.data,
      updatedBy: session.name || session.email || 'Studio',
    });
    const saved = await createVillage(village);
    return json({ data: saved }, 201);
  } catch (error: any) {
    return json({ error: { code: 'conflict', message: error.message || 'Could not create village.' } }, 409);
  }
};
