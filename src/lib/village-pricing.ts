import type { BookingRecord } from './booking';
import type { Village, VillageTheme } from './village-store';

export type VillageTentSize = '5M' | '6M';

/**
 * Tent suitability for villages (5M and 6M only, no 4M):
 * - 5M: 1–4 people
 * - 6M: min 4 people (up to 6)
 */
export function suitableVillageTents(guests: number): VillageTentSize[] {
  const n = Math.max(1, Math.floor(guests));
  if (n <= 3) return ['5M'];
  if (n === 4) return ['5M', '6M'];
  return ['6M'];
}

export interface VillageGuestPriceInput {
  tentSize: VillageTentSize;
  guests: number;
  nightPackageId: string;
  theme?: VillageTheme;
  extraIds?: string[];
}

export interface VillageGuestPrice {
  tentSize: VillageTentSize;
  tentLabel: string;
  guests: number;
  nightPackageId: string;
  nightLabel: string;
  nights: number;
  checkinDate: string;
  checkoutDate: string;
  basePriceGbp: number;
  extraGuests: number;
  extraGuestPriceGbp: number;
  theme: VillageTheme;
  themePriceGbp: number;
  selectedExtras: { id: string; title: string; priceGbp: number }[];
  extrasPriceGbp: number;
  totalGbp: number;
  depositHoldGbp: number;
}

export function calculateVillageGuestPrice(village: Village, input: VillageGuestPriceInput): VillageGuestPrice {
  const guests = Math.max(1, Math.min(6, Math.floor(input.guests)));
  const suitable = suitableVillageTents(guests);
  const tentSize: VillageTentSize = suitable.includes(input.tentSize) ? input.tentSize : suitable[0];

  const pkg =
    village.nightPackages.find((p) => p.id === input.nightPackageId) ||
    village.nightPackages[0];
  if (!pkg) throw new Error('This village has no night packages configured.');

  const basePriceGbp = tentSize === '6M' ? pkg.price6m : pkg.price5m;
  const extraGuests = Math.max(0, guests - 2);
  const extraGuestPriceGbp = extraGuests * village.extraPersonGbp;

  let theme: VillageTheme = 'signature';
  let themePriceGbp = 0;
  if (village.themeMode === 'single_theme_organiser') {
    theme = village.singleTheme;
    themePriceGbp = 0;
  } else if (village.themeMode === 'single_theme_guest') {
    theme = village.singleTheme;
    themePriceGbp = theme === 'signature' ? 0 : village.themeUpgradeGbp;
  } else if (village.themeMode === 'guest_choice') {
    theme = input.theme && input.theme !== 'signature' ? input.theme : 'signature';
    themePriceGbp = theme === 'signature' ? 0 : village.themeUpgradeGbp;
  }

  // Max 2 extras per event, only enabled ones.
  const enabledExtras = village.extras.filter((e) => e.enabled).slice(0, 2);
  const wanted = new Set((input.extraIds || []).slice(0, 2));
  const selectedExtras = enabledExtras
    .filter((e) => wanted.has(e.id))
    .map((e) => ({ id: e.id, title: e.title, priceGbp: e.priceGbp }));
  const extrasPriceGbp = selectedExtras.reduce((sum, e) => sum + e.priceGbp, 0);

  const totalGbp = Math.round((basePriceGbp + extraGuestPriceGbp + themePriceGbp + extrasPriceGbp) * 100) / 100;

  return {
    tentSize,
    tentLabel: `${tentSize} Bell Tent`,
    guests,
    nightPackageId: pkg.id,
    nightLabel: pkg.label,
    nights: pkg.nights,
    checkinDate: pkg.checkinDate,
    checkoutDate: pkg.checkoutDate,
    basePriceGbp,
    extraGuests,
    extraGuestPriceGbp,
    theme,
    themePriceGbp,
    selectedExtras,
    extrasPriceGbp,
    totalGbp,
    depositHoldGbp: village.depositHoldGbp,
  };
}

export interface LogisticsFeeBreakdown {
  baseFeeGbp: number;
  billableMiles: number;
  mileageFeeGbp: number;
  overnightFeeGbp: number;
  grossFeeGbp: number;
  tierDiscountGbp: number;
  netFeeGbp: number;
  appliedTierMinTents: number | null;
}

/**
 * Internal logistics fee calculator: base + mileage beyond 50 miles + overnights,
 * reduced by the highest matching reduction tier based on booked tent count.
 */
export function calculateLogisticsFee(village: Village, bookedTents: number): LogisticsFeeBreakdown {
  const { baseFeeGbp, milesOneWay, mileageRateBeyond50, overnights, overnightRateGbp, reductionTiers } = village.logistics;
  const billableMiles = Math.max(0, milesOneWay - 50);
  const mileageFeeGbp = Math.round(billableMiles * mileageRateBeyond50 * 100) / 100;
  const overnightFeeGbp = Math.round(Math.max(0, overnights) * overnightRateGbp * 100) / 100;
  const grossFeeGbp = Math.round((baseFeeGbp + mileageFeeGbp + overnightFeeGbp) * 100) / 100;

  const matching = [...(reductionTiers || [])]
    .filter((t) => bookedTents >= t.minTents)
    .sort((a, b) => b.discountGbp - a.discountGbp);
  const best = matching[0] || null;
  const tierDiscountGbp = best ? Math.min(grossFeeGbp, best.discountGbp) : 0;
  const netFeeGbp = Math.max(0, Math.round((grossFeeGbp - tierDiscountGbp) * 100) / 100);

  return {
    baseFeeGbp,
    billableMiles,
    mileageFeeGbp,
    overnightFeeGbp,
    grossFeeGbp,
    tierDiscountGbp,
    netFeeGbp,
    appliedTierMinTents: best ? best.minTents : null,
  };
}

export interface VillageAvailability {
  booked5m: number;
  booked6m: number;
  bookedTotal: number;
  remaining5m: number;
  remaining6m: number;
  remainingTotal: number;
  fewTentsLeft: boolean;
  soldOut: boolean;
  pastDeadline: boolean;
  meetsMinimum: boolean;
  /** Kit lead-time guidance for Trystan when approaching or exceeding stock. */
  leadTimeNote: string | null;
}

export function bookingsForVillage(village: Village, allBookings: BookingRecord[]): BookingRecord[] {
  return allBookings.filter((b) => b.eventSlug === village.slug);
}

export function villageAvailability(village: Village, allBookings: BookingRecord[], now = new Date()): VillageAvailability {
  const mine = bookingsForVillage(village, allBookings);
  let booked5m = 0;
  let booked6m = 0;
  for (const b of mine) {
    if (b.tentType.toUpperCase().includes('6M')) booked6m += 1;
    else booked5m += 1;
  }
  const bookedTotal = booked5m + booked6m;
  const remaining5m = Math.max(0, village.maxTents5m - booked5m);
  const remaining6m = Math.max(0, village.maxTents6m - booked6m);
  const remainingTotal = remaining5m + remaining6m;
  const soldOut = remainingTotal === 0;
  const fewTentsLeft = !soldOut && remainingTotal <= 3;

  const todayYmd = now.toISOString().slice(0, 10);
  const pastDeadline = Boolean(village.bookingDeadline && todayYmd > village.bookingDeadline);
  const meetsMinimum = bookedTotal >= village.minTentsGoNoGo;

  let leadTimeNote: string | null = null;
  if (soldOut || fewTentsLeft) {
    const startMs = new Date(`${village.eventStartDate}T12:00:00Z`).getTime();
    const daysAway = Math.round((startMs - now.getTime()) / 86400000);
    if (daysAway >= 90) {
      const buyBy = new Date(startMs - 60 * 86400000).toISOString().slice(0, 10);
      leadTimeNote = `3+ months away — if expanding capacity, buy kit by ${buyBy}.`;
    } else if (daysAway >= 0) {
      leadTimeNote = 'Close to event date — confirm any extra tents within 24 hours.';
    }
  }

  return {
    booked5m,
    booked6m,
    bookedTotal,
    remaining5m,
    remaining6m,
    remainingTotal,
    fewTentsLeft,
    soldOut,
    pastDeadline,
    meetsMinimum,
    leadTimeNote,
  };
}

export interface VillageOpsSummary {
  totalTents: number;
  totalGuests: number;
  kitItems: { item: string; qty: number }[];
  supplierOrders: { supplier: string; item: string; qty: number }[];
  crewHoursTotal: number;
  recommendedCrew: number;
  crewWarning: string | null;
}

/**
 * Ops outputs at deadline: per-item kit allocation, supplier order list,
 * and crew plan at 2 hours per tent per person.
 */
export function villageOpsSummary(village: Village, allBookings: BookingRecord[]): VillageOpsSummary {
  const mine = bookingsForVillage(village, allBookings);
  const totalTents = mine.length;
  const totalGuests = mine.reduce((sum, b) => sum + Math.max(1, Number(b.guests) || 2), 0);

  let comfortPacks = 0;
  let foodBaskets = 0;
  let conciergeMenus = 0;
  let themeBoxes = 0;

  for (const b of mine) {
    for (const addon of b.addons || []) {
      const t = addon.title.toLowerCase();
      if (t.includes('comfort')) comfortPacks += 1;
      if (t.includes('food') || t.includes('basket')) foodBaskets += 1;
      if (t.includes('concierge')) conciergeMenus += 1;
      if (t.includes('theme')) themeBoxes += 1;
    }
  }

  const kitItems = [
    { item: '5M Bell Tents', qty: mine.filter((b) => !b.tentType.toUpperCase().includes('6M')).length },
    { item: '6M Bell Tents', qty: mine.filter((b) => b.tentType.toUpperCase().includes('6M')).length },
    { item: 'Camp / air beds', qty: totalGuests },
    { item: 'Linen & bedding sets', qty: totalGuests },
    { item: 'Rugs', qty: totalTents },
    { item: 'Bedside tables', qty: totalTents * 2 },
    { item: 'Lanterns', qty: totalTents },
    { item: 'Tent number signs', qty: totalTents },
    ...(themeBoxes > 0 ? [{ item: 'Theme styling boxes', qty: themeBoxes }] : []),
  ].filter((row) => row.qty > 0);

  const supplierOrders = [
    ...(totalGuests > 0 ? [{ supplier: 'Linen hire', item: 'Guest bedding & towel sets', qty: totalGuests }] : []),
    ...(comfortPacks > 0 ? [{ supplier: 'Oir / Comfort packs', item: 'Comfort pack sets', qty: comfortPacks }] : []),
    ...(foodBaskets > 0 ? [{ supplier: 'Local bakery / supplier', item: 'Morning food baskets', qty: foodBaskets }] : []),
    ...(conciergeMenus > 0 ? [{ supplier: 'Concierge supplier', item: 'Fixed menu packs', qty: conciergeMenus }] : []),
  ];

  // 2 hrs per tent per person
  const crewHoursTotal = totalTents * 2;
  const recommendedCrew = totalTents === 0 ? 0 : Math.max(2, Math.ceil(crewHoursTotal / 8));
  const crewWarning =
    crewHoursTotal > 16
      ? `${crewHoursTotal} person-hours needed (${recommendedCrew}+ crew for a single 8-hour setup day, or split across 2 days).`
      : null;

  return {
    totalTents,
    totalGuests,
    kitItems,
    supplierOrders,
    crewHoursTotal,
    recommendedCrew,
    crewWarning,
  };
}
