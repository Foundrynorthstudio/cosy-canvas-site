import { earlyBirdDiscountRate } from './early-bird';
import { DEFAULT_PRICING_SETTINGS, type BaseLocation, type PricingSettings } from './pricing-settings';

export type TentSize = '5M' | '6M';
export type BookingMode = 'camping' | 'party';
export type PartyType = 'daytime' | 'sleepover';
export type BeddingChoice = 'none' | 'camp_bed' | 'made_up';
export type FulfillmentChoice = 'deluxe' | 'diy';

export interface TravelQuote {
  postcode: string;
  baseId: string;
  baseName: string;
  oneWayMiles: number;
  totalDrivenMiles: number;
  crew: 1 | 2;
  ratePerMile: number;
  fee: number;
  minNights: number;
  islandOrRemote: boolean;
  displayLine: string;
}

export interface PriceInput {
  mode?: BookingMode;
  partyType?: PartyType;
  sleepingBags?: number;
  guests: number;
  tentSize?: TentSize;
  tents?: number;
  nights: number;
  checkinDate?: string;
  bedding: BeddingChoice;
  coldNightBeds?: number;
  fulfillment: FulfillmentChoice;
  addons?: Record<string, boolean>;
  travelFee?: number;
}

export interface PriceBreakdown {
  tentSize: TentSize;
  tentLabel: string;
  nights: number;
  baseTentPrice: number;
  earlyBirdRate: number;
  discountedTentPrice: number;
  beddingTitle: string;
  beddingPrice: number;
  coldNightBeds: number;
  coldNightPrice: number;
  sleepingBags: number;
  sleepingBagsPrice: number;
  selectedAddons: { key: string; title: string; price: number }[];
  addonsTotal: number;
  fulfillmentPrice: number;
  totalRentalPrice: number;
}

const ISLAND_POSTCODE_RE = /^(HS\d|ZE\d|KW1[5-7]\b|IV4[0-9]\b|IV5[1-6]\b|PA20\b|PA4[1-9]\b|PA6[0-9]\b|PA7[0-8]\b|KA2[78]\b|PH4[2-4]\b)/i;

export function isIslandOrRemotePostcode(postcode: string): boolean {
  const clean = postcode.trim().toUpperCase();
  return ISLAND_POSTCODE_RE.test(clean);
}

/** Suggest the cold-night bed upgrade in spring (Mar–Apr) and autumn (Sep–Oct). */
export function isColdNightSuggested(checkinDate: string | undefined): boolean {
  if (!checkinDate || !/^\d{4}-\d{2}-\d{2}$/.test(checkinDate)) return false;
  const month = Number(checkinDate.slice(5, 7));
  return month === 3 || month === 4 || month === 9 || month === 10;
}

/**
 * Capacities from FR-0005:
 * - Camping: 5M = 1–4 people; 6M = 5–6 with our beds, up to 8 own bedding (only offered to 5+).
 * - Kids sleepover: 5M = up to 8 kids; 6M = up to 12 kids (offered to 5+).
 */
export function suitableTentSizes(
  guests: number,
  mode: BookingMode = 'camping',
  bedding: BeddingChoice = 'none',
  partyType: PartyType = 'sleepover',
): TentSize[] {
  const n = Math.max(1, Math.floor(guests || 1));
  if (mode === 'party') {
    const fiveMMax = partyType === 'daytime' ? 10 : 8;
    if (n <= 4) return ['5M'];
    if (n <= fiveMMax) return ['5M', '6M'];
    return ['6M'];
  }
  if (n <= 4) return ['5M'];
  if (bedding !== 'none' && n > 6) return ['6M'];
  return ['6M'];
}

export function defaultTentSize(
  guests: number,
  mode: BookingMode = 'camping',
  partyType: PartyType = 'sleepover',
): TentSize {
  if (mode === 'party') return guests > (partyType === 'daytime' ? 10 : 8) ? '6M' : '5M';
  return guests >= 5 ? '6M' : '5M';
}

export function haversineMiles(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 3958.7613;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function formatRate(rate: number): string {
  return rate < 1 ? `${Math.round(rate * 100)}p` : `£${rate.toFixed(2)}`;
}

export function calculateNearestBaseTravel(
  postcode: string,
  destLat: number,
  destLon: number,
  opts: { tentSize?: TentSize; tents?: number; mode?: BookingMode } = {},
  settings: PricingSettings = DEFAULT_PRICING_SETTINGS,
): TravelQuote {
  const activeBases = settings.travel.bases.filter((b) => b.active);
  const pool: BaseLocation[] = activeBases.length ? activeBases : settings.travel.bases;

  let nearest = pool[0];
  let bestStraight = Infinity;
  for (const base of pool) {
    const d = haversineMiles(base.latitude, base.longitude, destLat, destLon);
    if (d < bestStraight) {
      bestStraight = d;
      nearest = base;
    }
  }

  const oneWayMiles = Math.max(1, Math.round(bestStraight * settings.travel.roadFactor));
  const tents = Math.max(1, opts.tents ?? 1);
  const isParty = opts.mode === 'party';
  const crew: 1 | 2 = opts.tentSize === '6M' || tents >= (isParty ? 2 : 3) ? 2 : 1;
  const ratePerMile = crew === 2 ? settings.travel.ratePerMileTwoCrew : settings.travel.ratePerMileOneCrew;
  const islandPostcode = isIslandOrRemotePostcode(postcode);

  if (isParty) {
    const freeMiles = settings.partyPackages.freeTravelMiles;
    const maxMiles = settings.partyPackages.maxTravelMiles;
    const overMax = oneWayMiles >= maxMiles;
    const islandOrRemote = islandPostcode || overMax;
    const extraOneWay = islandOrRemote ? 0 : Math.max(0, oneWayMiles - freeMiles);
    const totalDrivenMiles = extraOneWay * 4;
    const fee = islandOrRemote ? 0 : Math.round(totalDrivenMiles * ratePerMile);
    const displayLine = islandPostcode
      ? `Travel: on request — ${postcode.toUpperCase()} is an island or remote location (ferries at cost).`
      : overMax
        ? `Travel: on request — ${oneWayMiles} miles from our ${nearest.name} base (${maxMiles}+ miles is quoted on request).`
        : fee === 0
          ? `Travel: Included (within ${freeMiles} miles of our ${nearest.name} base)`
          : `Travel: £${fee} (${totalDrivenMiles} extra miles at ${formatRate(ratePerMile)} a mile)`;

    return {
      postcode: postcode.trim().toUpperCase(),
      baseId: nearest.id,
      baseName: nearest.name,
      oneWayMiles,
      totalDrivenMiles,
      crew,
      ratePerMile,
      fee,
      minNights: 1,
      islandOrRemote,
      displayLine,
    };
  }

  const totalDrivenMiles = oneWayMiles * 4;
  const fee = Math.round(totalDrivenMiles * ratePerMile);

  let minNights = settings.travel.deliveredMinNights;
  if (oneWayMiles >= settings.travel.farDistanceMilesOneWay && tents < 2) {
    minNights = settings.travel.farMinNights;
  }

  const islandOrRemote = islandPostcode;
  const displayLine = islandOrRemote
    ? `Travel: on request — ${postcode.toUpperCase()} is an island or remote location (ferries at cost).`
    : `Travel: £${fee} — ${totalDrivenMiles} miles at ${formatRate(ratePerMile)} a mile (two return trips from our ${nearest.name} base: set-up and collection)`;

  return {
    postcode: postcode.trim().toUpperCase(),
    baseId: nearest.id,
    baseName: nearest.name,
    oneWayMiles,
    totalDrivenMiles,
    crew,
    ratePerMile,
    fee,
    minNights,
    islandOrRemote,
    displayLine,
  };
}

export function calculateBookingPrice(
  input: PriceInput,
  settings: PricingSettings = DEFAULT_PRICING_SETTINGS,
  now = new Date(),
): PriceBreakdown {
  const mode: BookingMode = input.mode ?? 'camping';
  const partyType: PartyType = input.partyType === 'daytime' ? 'daytime' : 'sleepover';
  const guests = Math.max(1, Math.floor(input.guests || 1));
  const nights = mode === 'party' && partyType === 'daytime' ? 1 : Math.max(1, Math.floor(input.nights || 1));
  const tentSize: TentSize = input.tentSize ?? defaultTentSize(guests, mode, partyType);

  let baseTentPrice = 0;
  let tentLabel = tentSize === '6M' ? '6M Bell Tent' : '5M Bell Tent';
  let beddingPrice = 0;
  let beddingTitle = 'Tent only (own bedding)';
  let coldNightBeds = 0;
  let coldNightPrice = 0;
  let sleepingBags = 0;
  let sleepingBagsPrice = 0;

  if (mode === 'party') {
    const pp = settings.partyPackages;
    const sixMUpgrade = tentSize === '6M' ? pp.sixMUpgrade : 0;
    if (partyType === 'daytime') {
      baseTentPrice = pp.daytimePrice + sixMUpgrade;
      tentLabel = `Daytime Party · ${tentSize} Bell Tent (up to 4 hours)`;
      beddingTitle = 'Styled party tent (rugs, cushions, fairy lights & bunting)';
    } else {
      const extraKids = Math.max(0, guests - 6);
      const extraNights = Math.max(0, nights - 1);
      baseTentPrice = pp.sleepoverPrice + extraKids * pp.extraChildPrice + extraNights * pp.extraNightPrice + sixMUpgrade;
      tentLabel = `Kids Sleepover · ${tentSize} Bell Tent`;
      beddingTitle = 'Sleep mat & pillow per child (bring own sleeping bags)';
      const maxBags = Math.min(guests, Math.max(0, Math.floor(pp.sleepingBagStock)));
      sleepingBags = Math.max(0, Math.min(maxBags, Math.floor(input.sleepingBags || 0)));
      sleepingBagsPrice = sleepingBags * pp.sleepingBagPrice;
    }
  } else {
    const tentRates = tentSize === '6M' ? settings.tents.sixM : settings.tents.fiveM;
    const firstNightBase =
      input.fulfillment === 'diy'
        ? Math.max(0, tentRates.firstNight - settings.selfCollect.discountFirstNight)
        : tentRates.firstNight;
    baseTentPrice = firstNightBase + tentRates.extraNight * Math.max(0, nights - 1);

    // Made-up bed is delivered only.
    const effectiveBedding: BeddingChoice =
      input.fulfillment === 'diy' && input.bedding === 'made_up' ? 'camp_bed' : input.bedding;

    if (effectiveBedding === 'camp_bed') {
      beddingPrice = settings.bedding.campBedPerGuest * guests;
      beddingTitle = 'Camp bed';
    } else if (effectiveBedding === 'made_up') {
      beddingPrice = settings.bedding.madeUpBedPerGuest * guests;
      beddingTitle = 'Made-up bed';
    }

    coldNightBeds = Math.max(0, Math.floor(input.coldNightBeds || 0));
    coldNightPrice = coldNightBeds * settings.bedding.coldNightPerBed;
  }

  const earlyBirdRate = input.checkinDate ? earlyBirdDiscountRate(input.checkinDate, now) : 0;
  const discountedTentPrice = Math.round(baseTentPrice * (1 - earlyBirdRate) * 100) / 100;

  const foodBasketPrice =
    settings.campingAddons.foodBasketBaseForTwo +
    Math.max(0, guests - 2) * settings.campingAddons.foodBasketExtraGuest;

  const addonCatalog: Record<string, { title: string; price: number }> =
    mode === 'party'
      ? {
          party_movie: { title: 'Movie night', price: settings.campingAddons.movieNight },
          party_pack: { title: 'Party pack', price: settings.partyAddons.partyPackPerChild * guests },
          ...(settings.partyAddons.midnightFeastEnabled
            ? { midnight_feast: { title: 'Midnight feast box', price: settings.partyAddons.midnightFeastPerChild * guests } }
            : {}),
        }
      : {
          woodburner: { title: 'Wood burner', price: settings.campingAddons.woodburner },
          starlink: { title: 'Starlink Wi-Fi', price: settings.campingAddons.starlinkPerNight * nights },
          comfort_pack: { title: 'Comfort pack', price: settings.campingAddons.comfortPack * guests },
          ...(settings.campingAddons.foodBasketEnabled
            ? { food_basket: { title: 'Food basket', price: foodBasketPrice } }
            : {}),
          movie_night: { title: 'Movie night', price: settings.campingAddons.movieNight },
        };

  const selectedAddons: { key: string; title: string; price: number }[] = [];
  let addonsTotal = 0;
  for (const [key, enabled] of Object.entries(input.addons ?? {})) {
    if (enabled && addonCatalog[key]) {
      selectedAddons.push({ key, ...addonCatalog[key] });
      addonsTotal += addonCatalog[key].price;
    }
  }

  const fulfillmentPrice =
    mode !== 'party' && input.fulfillment === 'diy'
      ? 0
      : Math.max(0, Math.round((input.travelFee ?? 0) * 100) / 100);
  const totalRentalPrice =
    Math.round((discountedTentPrice + beddingPrice + coldNightPrice + sleepingBagsPrice + addonsTotal + fulfillmentPrice) * 100) / 100;

  return {
    tentSize,
    tentLabel,
    nights,
    baseTentPrice,
    earlyBirdRate,
    discountedTentPrice,
    beddingTitle,
    beddingPrice,
    coldNightBeds,
    coldNightPrice,
    sleepingBags,
    sleepingBagsPrice,
    selectedAddons,
    addonsTotal,
    fulfillmentPrice,
    totalRentalPrice,
  };
}
