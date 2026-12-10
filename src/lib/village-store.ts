import { randomBytes, randomUUID } from 'node:crypto';
import { mutateCollection, readCollection } from './json-collection';

export const VILLAGE_PRESETS = ['wedding', 'celebration', 'endurance', 'festival'] as const;
export type VillagePreset = (typeof VILLAGE_PRESETS)[number];

export const VILLAGE_PRESET_LABELS: Record<VillagePreset, string> = {
  wedding: 'Wedding',
  celebration: 'Group celebration',
  endurance: 'Endurance event',
  festival: 'Festival',
};

export const VILLAGE_THEMES = ['signature', 'tartan', 'boho', 'coastal', 'woodland'] as const;
export type VillageTheme = (typeof VILLAGE_THEMES)[number];

export const THEME_LABELS: Record<VillageTheme, string> = {
  signature: 'Signature (included)',
  tartan: 'Tartan',
  boho: 'Boho',
  coastal: 'Coastal',
  woodland: 'Woodland',
};

export type ThemeMode = 'signature_only' | 'single_theme_organiser' | 'single_theme_guest' | 'guest_choice';
export type DealType = 'organiser_funded' | 'commission' | 'trade';
export type VillageStatus = 'draft' | 'live' | 'closed';

export interface NightPackage {
  id: string;
  label: string;
  nights: number;
  checkinDate: string;
  checkoutDate: string;
  /** Base price for 5M (covers 2 people). */
  price5m: number;
  /** Base price for 6M (covers 2 people). */
  price6m: number;
}

export interface VillageExtra {
  id: string;
  title: string;
  description: string;
  contents: string;
  costGbp: number;
  priceGbp: number;
  stockLimit: number | null;
  cutoffDays: number;
  enabled: boolean;
}

export interface LogisticsReductionTier {
  minTents: number;
  discountGbp: number;
}

export interface VillageWaitlistEntry {
  id: string;
  name: string;
  email: string;
  phone: string;
  guests: number;
  notes: string;
  createdAt: string;
}

export interface DepositHoldRecord {
  bookingRef: string;
  amountGbp: number;
  status: 'pending_approval' | 'held' | 'failed' | 'released' | 'part_captured';
  paymentIntentId?: string;
  capturedGbp?: number;
  note?: string;
  updatedAt: string;
}

export interface Village {
  slug: string;
  name: string;
  preset: VillagePreset;
  status: VillageStatus;
  venueName: string;
  venuePostcode: string;
  venueAddress: string;
  eventStartDate: string;
  eventEndDate: string;
  /** YYYY-MM-DD booking cut-off (default 12 weeks before eventStartDate). */
  bookingDeadline: string;
  organiserName: string;
  organiserEmail: string;
  organiserToken: string;
  /** Branding & arrival info shown on Screen 1. */
  heroTagline: string;
  welcomeNote: string;
  directions: string;
  whatToBring: string;
  facilities: string;
  /** Tent inventory & pricing rules (5M and 6M only, no 4M). */
  maxTents5m: number;
  maxTents6m: number;
  minTentsGoNoGo: number;
  /** Extra charge per person above 2 people (per stay). */
  extraPersonGbp: number;
  depositHoldGbp: number;
  nightPackages: NightPackage[];
  /** Theme configuration. */
  themeMode: ThemeMode;
  singleTheme: VillageTheme;
  themeUpgradeGbp: number;
  themeStock: Record<Exclude<VillageTheme, 'signature'>, number>;
  /** Up to 2 guest extras enabled per event. */
  extras: VillageExtra[];
  /** Deal type & internal logistics fee calculator. */
  dealType: DealType;
  logistics: {
    baseFeeGbp: number;
    milesOneWay: number;
    mileageRateBeyond50: number;
    overnights: number;
    overnightRateGbp: number;
    reductionTiers: LogisticsReductionTier[];
  };
  waitlist: VillageWaitlistEntry[];
  depositHolds: DepositHoldRecord[];
  createdAt: string;
  updatedAt: string;
  updatedBy?: string;
}

export function slugifyVillage(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function addDaysYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return ymd;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function defaultDeadline(eventStartDate: string, weeksBefore = 12): string {
  return addDaysYmd(eventStartDate, -weeksBefore * 7);
}

export function defaultExtrasForPreset(preset: VillagePreset): VillageExtra[] {
  const isEnduranceOrFest = preset === 'endurance' || preset === 'festival';
  return [
    {
      id: 'comfort_pack',
      title: 'Comfort pack',
      description: 'Extra cosy touches waiting in your tent on arrival.',
      contents: '2× hot water bottles, fleece throws, eye masks, ear plugs, Oir soap',
      costGbp: 14,
      priceGbp: 35,
      stockLimit: 30,
      cutoffDays: 14,
      enabled: true,
    },
    isEnduranceOrFest
      ? {
          id: 'concierge_menu',
          title: 'Concierge fixed menu',
          description: 'Pre-ordered breakfast and recovery supplies waiting at your tent.',
          contents: 'Porridge pots, fruit, coffee bags, electrolytes, flapjacks',
          costGbp: 18,
          priceGbp: 40,
          stockLimit: 30,
          cutoffDays: 14,
          enabled: true,
        }
      : {
          id: 'food_basket',
          title: 'Morning food basket',
          description: 'Local breakfast hamper delivered to your tent.',
          contents: 'Pastries, sourdough, Scottish butter, jam, fresh orange juice, coffee',
          costGbp: 20,
          priceGbp: 45,
          stockLimit: 25,
          cutoffDays: 14,
          enabled: true,
        },
  ];
}

export function buildVillageFromPreset(input: {
  name: string;
  slug?: string;
  preset: VillagePreset;
  venueName: string;
  venuePostcode?: string;
  venueAddress?: string;
  eventStartDate: string;
  eventEndDate: string;
  organiserName?: string;
  organiserEmail?: string;
  updatedBy?: string;
}): Village {
  const slug = slugifyVillage(input.slug || input.name) || `village-${randomUUID().slice(0, 6)}`;
  const start = input.eventStartDate;
  const end = input.eventEndDate || addDaysYmd(start, 2);
  const nights = Math.max(1, Math.round((new Date(`${end}T12:00:00Z`).getTime() - new Date(`${start}T12:00:00Z`).getTime()) / 86400000));
  const now = new Date().toISOString();

  const packages: NightPackage[] =
    nights >= 2
      ? [
          {
            id: 'full_stay',
            label: `${nights} nights (${start} to ${end})`,
            nights,
            checkinDate: start,
            checkoutDate: end,
            price5m: 119 + (nights - 1) * 69,
            price6m: 169 + (nights - 1) * 89,
          },
          {
            id: 'one_night',
            label: `1 night (${start} to ${addDaysYmd(start, 1)})`,
            nights: 1,
            checkinDate: start,
            checkoutDate: addDaysYmd(start, 1),
            price5m: 159,
            price6m: 209,
          },
        ]
      : [
          {
            id: 'one_night',
            label: `1 night (${start} to ${end})`,
            nights: 1,
            checkinDate: start,
            checkoutDate: end,
            price5m: 159,
            price6m: 209,
          },
        ];

  const isWedding = input.preset === 'wedding';
  return {
    slug,
    name: input.name.trim(),
    preset: input.preset,
    status: 'draft',
    venueName: input.venueName.trim(),
    venuePostcode: (input.venuePostcode || '').trim().toUpperCase(),
    venueAddress: (input.venueAddress || '').trim(),
    eventStartDate: start,
    eventEndDate: end,
    bookingDeadline: defaultDeadline(start, 12),
    organiserName: (input.organiserName || '').trim(),
    organiserEmail: (input.organiserEmail || '').trim().toLowerCase(),
    organiserToken: randomBytes(12).toString('hex'),
    heroTagline: isWedding ? 'Glamping village for wedding guests' : 'Cosy Canvas event village',
    welcomeNote: isWedding
      ? 'Stay right on site in a furnished 5M or 6M bell tent, pitched and ready before you arrive.'
      : 'Furnished 5M and 6M bell tents pitched and ready for your stay.',
    directions: 'Follow venue signs on arrival. Our crew will direct you to the bell tent village.',
    whatToBring: 'Warm layers for the evening, a torch, and any personal toiletries. Bedding and towels are provided.',
    facilities: 'Toilets and hot showers are available on site.',
    maxTents5m: 12,
    maxTents6m: 4,
    minTentsGoNoGo: 5,
    extraPersonGbp: 40,
    depositHoldGbp: 200,
    nightPackages: packages,
    themeMode: isWedding ? 'guest_choice' : 'signature_only',
    singleTheme: 'signature',
    themeUpgradeGbp: 35,
    themeStock: { tartan: 4, boho: 4, coastal: 4, woodland: 4 },
    extras: defaultExtrasForPreset(input.preset),
    dealType: isWedding || input.preset === 'celebration' ? 'organiser_funded' : 'commission',
    logistics: {
      baseFeeGbp: 350,
      milesOneWay: 40,
      mileageRateBeyond50: 1.5,
      overnights: 0,
      overnightRateGbp: 120,
      reductionTiers: [
        { minTents: 10, discountGbp: 150 },
        { minTents: 15, discountGbp: 350 },
      ],
    },
    waitlist: [],
    depositHolds: [],
    createdAt: now,
    updatedAt: now,
    updatedBy: input.updatedBy,
  };
}

export async function listVillages(): Promise<Village[]> {
  const items = await readCollection<Village>('villages');
  return items.sort((a, b) => a.eventStartDate.localeCompare(b.eventStartDate));
}

export async function getVillageBySlug(slug: string): Promise<Village | null> {
  const wanted = slugifyVillage(slug);
  if (!wanted) return null;
  return (await readCollection<Village>('villages')).find((v) => v.slug === wanted) ?? null;
}

export async function createVillage(village: Village): Promise<Village> {
  return mutateCollection<Village, Village>('villages', (items) => {
    if (items.some((v) => v.slug === village.slug)) {
      throw new Error(`A village with slug "${village.slug}" already exists.`);
    }
    return { items: [village, ...items], result: village };
  });
}

export async function updateVillage(slug: string, patch: Partial<Village>, updatedBy: string): Promise<Village | null> {
  return mutateCollection<Village, Village | null>('villages', (items) => {
    const index = items.findIndex((v) => v.slug === slug);
    if (index === -1) return { items, result: null };
    const next: Village = {
      ...items[index],
      ...patch,
      slug: items[index].slug,
      organiserToken: items[index].organiserToken,
      createdAt: items[index].createdAt,
      updatedAt: new Date().toISOString(),
      updatedBy,
    };
    const copy = [...items];
    copy[index] = next;
    return { items: copy, result: next };
  });
}

export async function addVillageWaitlist(
  slug: string,
  entry: Omit<VillageWaitlistEntry, 'id' | 'createdAt'>,
): Promise<VillageWaitlistEntry | null> {
  return mutateCollection<Village, VillageWaitlistEntry | null>('villages', (items) => {
    const index = items.findIndex((v) => v.slug === slug);
    if (index === -1) return { items, result: null };
    const created: VillageWaitlistEntry = {
      ...entry,
      id: `wl_${randomUUID().slice(0, 10)}`,
      createdAt: new Date().toISOString(),
    };
    const copy = [...items];
    copy[index] = { ...copy[index], waitlist: [created, ...(copy[index].waitlist || [])] };
    return { items: copy, result: created };
  });
}

export async function upsertVillageDepositHold(slug: string, hold: DepositHoldRecord): Promise<DepositHoldRecord | null> {
  return mutateCollection<Village, DepositHoldRecord | null>('villages', (items) => {
    const index = items.findIndex((v) => v.slug === slug);
    if (index === -1) return { items, result: null };
    const current = items[index].depositHolds || [];
    const rest = current.filter((h) => h.bookingRef !== hold.bookingRef);
    const copy = [...items];
    copy[index] = { ...copy[index], depositHolds: [hold, ...rest] };
    return { items: copy, result: hold };
  });
}
