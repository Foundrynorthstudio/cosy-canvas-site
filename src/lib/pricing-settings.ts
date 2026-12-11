import { readJsonStore, writeJsonStore } from './cloud-kv';

export interface BaseLocation {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  active: boolean;
}

export interface PricingSettings {
  tents: {
    fiveM: { firstNight: number; extraNight: number };
    sixM: { firstNight: number; extraNight: number };
  };
  bedding: {
    campBedPerGuest: number;
    madeUpBedPerGuest: number;
    coldNightPerBed: number;
  };
  selfCollect: {
    discountFirstNight: number;
    minNights: number;
  };
  campingAddons: {
    woodburner: number;
    starlinkPerNight: number;
    /** Priced per guest (£24/guest). */
    comfortPack: number;
    /** Legacy/display base for 2 guests (£34). */
    foodBasket: number;
    foodBasketBaseForTwo: number;
    foodBasketExtraGuest: number;
    /** Off until Trystan confirms food registration. */
    foodBasketEnabled: boolean;
    /** Flat per tent / per party (£45). */
    movieNight: number;
  };
  partyAddons: {
    movieNightPerChild: number;
    partyPackPerChild: number;
    midnightFeastPerChild: number;
    /** Off until Trystan confirms food registration. */
    midnightFeastEnabled: boolean;
  };
  partyPackages: {
    /** Daytime party (up to 4 hours, 5M, up to 10 kids). */
    daytimePrice: number;
    /** Sleepover (1 night, 5M, up to 6 kids, sleep mat + pillow per child). */
    sleepoverPrice: number;
    /** Extra child on a sleepover (up to 8 max in 5M). */
    extraChildPrice: number;
    /** Extra night on a sleepover. */
    extraNightPrice: number;
    /** 6M upgrade on request for groups of 5+ (up to 12 kids for a sleepover). */
    sixMUpgrade: number;
    /** Optional sleeping bag hire per child (fresh liner included). */
    sleepingBagPrice: number;
    /** Maximum sleeping bags available to hire on a party booking. */
    sleepingBagStock: number;
    /** One-way miles included in party package price. */
    freeTravelMiles: number;
    /** One-way miles at or above which party travel is quote-on-request only. */
    maxTravelMiles: number;
  };
  travel: {
    ratePerMileOneCrew: number;
    ratePerMileTwoCrew: number;
    roadFactor: number;
    deliveredMinNights: number;
    farDistanceMilesOneWay: number;
    farMinNights: number;
    bases: BaseLocation[];
  };
  depositHold: {
    amount: number;
    note: string;
  };
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_PRICING_SETTINGS: PricingSettings = {
  tents: {
    fiveM: { firstNight: 119, extraNight: 69 },
    sixM: { firstNight: 169, extraNight: 89 },
  },
  bedding: {
    campBedPerGuest: 25,
    madeUpBedPerGuest: 40,
    coldNightPerBed: 20,
  },
  selfCollect: {
    discountFirstNight: 40,
    minNights: 1,
  },
  campingAddons: {
    woodburner: 40,
    starlinkPerNight: 10,
    comfortPack: 24,
    foodBasket: 34,
    foodBasketBaseForTwo: 34,
    foodBasketExtraGuest: 12,
    foodBasketEnabled: false,
    movieNight: 45,
  },
  partyAddons: {
    movieNightPerChild: 8,
    partyPackPerChild: 6,
    midnightFeastPerChild: 8,
    midnightFeastEnabled: false,
  },
  partyPackages: {
    daytimePrice: 219,
    sleepoverPrice: 295,
    extraChildPrice: 24,
    extraNightPrice: 89,
    sixMUpgrade: 60,
    sleepingBagPrice: 12,
    sleepingBagStock: 12,
    freeTravelMiles: 25,
    maxTravelMiles: 100,
  },
  travel: {
    ratePerMileOneCrew: 0.85,
    ratePerMileTwoCrew: 1.15,
    roadFactor: 1.25,
    deliveredMinNights: 2,
    farDistanceMilesOneWay: 100,
    farMinNights: 3,
    bases: [
      { id: 'falkirk', name: 'Falkirk', latitude: 56.0019, longitude: -3.7839, active: true },
      { id: 'perthshire', name: 'Perthshire', latitude: 56.395, longitude: -3.4308, active: true },
      { id: 'cobleland', name: 'Cobleland', latitude: 56.1716, longitude: -4.3797, active: false },
    ],
  },
  depositHold: {
    amount: 200,
    note: 'A refundable card hold (not charged) is placed shortly before your stay and released after pack-down.',
  },
};

function mergeSettings(raw: Partial<PricingSettings> | null): PricingSettings {
  if (!raw) return structuredClone(DEFAULT_PRICING_SETTINGS);
  return {
    tents: {
      fiveM: { ...DEFAULT_PRICING_SETTINGS.tents.fiveM, ...raw.tents?.fiveM },
      sixM: { ...DEFAULT_PRICING_SETTINGS.tents.sixM, ...raw.tents?.sixM },
    },
    bedding: { ...DEFAULT_PRICING_SETTINGS.bedding, ...raw.bedding },
    selfCollect: { ...DEFAULT_PRICING_SETTINGS.selfCollect, ...raw.selfCollect },
    campingAddons: { ...DEFAULT_PRICING_SETTINGS.campingAddons, ...raw.campingAddons },
    partyAddons: { ...DEFAULT_PRICING_SETTINGS.partyAddons, ...raw.partyAddons },
    partyPackages: { ...DEFAULT_PRICING_SETTINGS.partyPackages, ...raw.partyPackages },
    travel: {
      ...DEFAULT_PRICING_SETTINGS.travel,
      ...raw.travel,
      bases: Array.isArray(raw.travel?.bases) && raw.travel.bases.length
        ? raw.travel.bases
        : structuredClone(DEFAULT_PRICING_SETTINGS.travel.bases),
    },
    depositHold: { ...DEFAULT_PRICING_SETTINGS.depositHold, ...raw.depositHold },
    updatedAt: raw.updatedAt,
    updatedBy: raw.updatedBy,
  };
}

export async function getPricingSettings(): Promise<PricingSettings> {
  try {
    const raw = await readJsonStore<Partial<PricingSettings>>('pricingSettings');
    return mergeSettings(raw);
  } catch (error) {
    console.error('[pricing-settings] read failed', error);
    return structuredClone(DEFAULT_PRICING_SETTINGS);
  }
}

export async function savePricingSettings(next: Partial<PricingSettings>, updatedBy: string): Promise<PricingSettings> {
  const saved: PricingSettings = {
    ...mergeSettings(next),
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  const ok = await writeJsonStore('pricingSettings', saved);
  if (!ok) throw new Error('Could not save pricing settings.');
  return saved;
}
