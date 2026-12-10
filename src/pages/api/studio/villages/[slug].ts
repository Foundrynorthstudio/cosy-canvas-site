import type { APIRoute } from 'astro';
import { z } from 'zod';
import { json } from '../../../../lib/api/errors';
import { sessionFromCookies } from '../../../../lib/studio-access';
import {
  getVillageBySlug,
  updateVillage,
  upsertVillageDepositHold,
  VILLAGE_PRESETS,
  VILLAGE_THEMES,
} from '../../../../lib/village-store';

const nightPackageSchema = z.strictObject({
  id: z.string().trim().min(1).max(40),
  label: z.string().trim().min(1).max(120),
  nights: z.coerce.number().int().min(1).max(14),
  checkinDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  checkoutDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  price5m: z.coerce.number().min(0).max(5000),
  price6m: z.coerce.number().min(0).max(5000),
});

const extraSchema = z.strictObject({
  id: z.string().trim().min(1).max(40),
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240),
  contents: z.string().trim().max(300),
  costGbp: z.coerce.number().min(0).max(1000),
  priceGbp: z.coerce.number().min(0).max(1000),
  stockLimit: z.coerce.number().int().min(0).max(500).nullable(),
  cutoffDays: z.coerce.number().int().min(0).max(180),
  enabled: z.boolean(),
});

const updateSchema = z.strictObject({
  name: z.string().trim().min(2).max(100),
  preset: z.enum(VILLAGE_PRESETS),
  status: z.enum(['draft', 'live', 'closed']),
  venueName: z.string().trim().min(2).max(120),
  venuePostcode: z.string().trim().max(20),
  venueAddress: z.string().trim().max(300),
  eventStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  eventEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  bookingDeadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  organiserName: z.string().trim().max(100),
  organiserEmail: z.string().trim().max(200),
  heroTagline: z.string().trim().max(160),
  welcomeNote: z.string().trim().max(1000),
  directions: z.string().trim().max(1000),
  whatToBring: z.string().trim().max(1000),
  facilities: z.string().trim().max(1000),
  maxTents5m: z.coerce.number().int().min(0).max(200),
  maxTents6m: z.coerce.number().int().min(0).max(100),
  minTentsGoNoGo: z.coerce.number().int().min(1).max(100),
  extraPersonGbp: z.coerce.number().min(0).max(500),
  depositHoldGbp: z.coerce.number().min(0).max(2000),
  nightPackages: z.array(nightPackageSchema).min(1).max(6),
  themeMode: z.enum(['signature_only', 'single_theme_organiser', 'single_theme_guest', 'guest_choice']),
  singleTheme: z.enum(VILLAGE_THEMES),
  themeUpgradeGbp: z.coerce.number().min(0).max(500),
  themeStock: z.strictObject({
    tartan: z.coerce.number().int().min(0).max(100),
    boho: z.coerce.number().int().min(0).max(100),
    coastal: z.coerce.number().int().min(0).max(100),
    woodland: z.coerce.number().int().min(0).max(100),
  }),
  extras: z.array(extraSchema).max(4),
  dealType: z.enum(['organiser_funded', 'commission', 'trade']),
  logistics: z.strictObject({
    baseFeeGbp: z.coerce.number().min(0).max(10000),
    milesOneWay: z.coerce.number().min(0).max(1000),
    mileageRateBeyond50: z.coerce.number().min(0).max(20),
    overnights: z.coerce.number().int().min(0).max(14),
    overnightRateGbp: z.coerce.number().min(0).max(1000),
    reductionTiers: z
      .array(z.strictObject({ minTents: z.coerce.number().int().min(1).max(200), discountGbp: z.coerce.number().min(0).max(10000) }))
      .max(6),
  }),
});

const holdActionSchema = z.strictObject({
  action: z.literal('deposit_hold'),
  bookingRef: z.string().trim().min(3).max(40),
  amountGbp: z.coerce.number().min(0).max(2000),
  status: z.enum(['pending_approval', 'held', 'failed', 'released', 'part_captured']),
  capturedGbp: z.coerce.number().min(0).max(2000).optional(),
  note: z.string().trim().max(300).optional(),
});

export const GET: APIRoute = async ({ params, cookies }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: { code: 'forbidden', message: 'Admins only.' } }, 403);
  const village = await getVillageBySlug(params.slug || '');
  if (!village) return json({ error: { code: 'not_found', message: 'Village not found.' } }, 404);
  return json({ data: village });
};

export const POST: APIRoute = async ({ params, cookies, request }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: { code: 'forbidden', message: 'Admins only.' } }, 403);
  const raw = await request.json().catch(() => null);

  if (raw && typeof raw === 'object' && (raw as { action?: string }).action === 'deposit_hold') {
    const parsedHold = holdActionSchema.safeParse(raw);
    if (!parsedHold.success) {
      return json({ error: { code: 'invalid_request', message: parsedHold.error.issues[0]?.message || 'Invalid hold update.' } }, 400);
    }
    const saved = await upsertVillageDepositHold(params.slug || '', {
      bookingRef: parsedHold.data.bookingRef,
      amountGbp: parsedHold.data.amountGbp,
      status: parsedHold.data.status,
      capturedGbp: parsedHold.data.capturedGbp,
      note: parsedHold.data.note,
      updatedAt: new Date().toISOString(),
    });
    if (!saved) return json({ error: { code: 'not_found', message: 'Village not found.' } }, 404);
    return json({ data: saved });
  }

  const parsed = updateSchema.safeParse(raw);
  if (!parsed.success) {
    return json({ error: { code: 'invalid_request', message: parsed.error.issues[0]?.message || 'Invalid village settings.' } }, 400);
  }
  const updated = await updateVillage(params.slug || '', parsed.data, session.name || session.email || 'Studio');
  if (!updated) return json({ error: { code: 'not_found', message: 'Village not found.' } }, 404);
  return json({ data: updated });
};
