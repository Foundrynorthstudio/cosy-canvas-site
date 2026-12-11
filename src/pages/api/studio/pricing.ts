import type { APIRoute } from 'astro';
import { z } from 'zod';
import { json } from '../../../lib/api/errors';
import { getPricingSettings, savePricingSettings } from '../../../lib/pricing-settings';
import { sessionFromCookies } from '../../../lib/studio-access';

const num = (min = 0, max = 10000) => z.coerce.number().min(min).max(max);

const baseSchema = z.strictObject({
  id: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(60),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  active: z.boolean(),
});

const pricingSchema = z.strictObject({
  tents: z.strictObject({
    fiveM: z.strictObject({ firstNight: num(1), extraNight: num(1) }),
    sixM: z.strictObject({ firstNight: num(1), extraNight: num(1) }),
  }),
  bedding: z.strictObject({
    campBedPerGuest: num(0),
    madeUpBedPerGuest: num(0),
    coldNightPerBed: num(0),
  }),
  selfCollect: z.strictObject({
    discountFirstNight: num(0),
    minNights: z.coerce.number().int().min(1).max(7),
  }),
  campingAddons: z.strictObject({
    woodburner: num(0),
    starlinkPerNight: num(0),
    comfortPack: num(0),
    foodBasket: num(0).optional().default(34),
    foodBasketBaseForTwo: num(0).optional().default(34),
    foodBasketExtraGuest: num(0).optional().default(12),
    foodBasketEnabled: z.boolean().optional().default(false),
    movieNight: num(0),
  }),
  partyAddons: z.strictObject({
    movieNightPerChild: num(0).optional().default(8),
    partyPackPerChild: num(0),
    midnightFeastPerChild: num(0),
    midnightFeastEnabled: z.boolean().optional().default(false),
  }),
  partyPackages: z.strictObject({
    daytimePrice: num(0).default(219),
    sleepoverPrice: num(0).default(295),
    extraChildPrice: num(0).default(24),
    extraNightPrice: num(0).default(89),
    sixMUpgrade: num(0).default(60),
    sleepingBagPrice: num(0).default(12),
    sleepingBagStock: z.coerce.number().int().min(0).max(200).default(12),
    freeTravelMiles: num(0, 200).default(25),
    maxTravelMiles: num(10, 500).default(100),
  }).optional(),
  travel: z.strictObject({
    ratePerMileOneCrew: num(0.1, 20),
    ratePerMileTwoCrew: num(0.1, 20),
    roadFactor: num(1, 2.5),
    deliveredMinNights: z.coerce.number().int().min(1).max(7),
    farDistanceMilesOneWay: num(10, 500),
    farMinNights: z.coerce.number().int().min(1).max(14),
    bases: z.array(baseSchema).min(1).max(10),
  }),
  depositHold: z.strictObject({
    amount: num(0, 5000),
    note: z.string().trim().min(1).max(400),
  }),
});

/** Admin-only Studio endpoint. API keys can never reach /api/studio/*. */
export const GET: APIRoute = async ({ cookies }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: { code: 'forbidden', message: 'Admins only.' } }, 403);
  return json({ data: await getPricingSettings() });
};

export const POST: APIRoute = async ({ cookies, request }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: { code: 'forbidden', message: 'Admins only.' } }, 403);
  const parsed = pricingSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json(
      { error: { code: 'invalid_request', message: parsed.error.issues[0]?.message || 'Invalid pricing settings.' } },
      400,
    );
  }
  const saved = await savePricingSettings(parsed.data, session.name || session.email || 'Studio');
  return json({ data: saved });
};
