import type { BookingRecord } from './booking';
import { deriveBookingStatus, isDiyFulfillment, statusLabel } from './booking';
import { buildKitManifest } from './booking-kit';
import { formatGbp, jobFinancials, todayIso as opsTodayIso } from './ops-metrics';
import { JOB_STAGES, JOB_TYPES, labelFor, type OpsJob, type OpsStore } from './ops-types';

export type FleetKey =
  | 'tents4'
  | 'tents5'
  | 'tents6'
  | 'mattresses'
  | 'linen'
  | 'pillows'
  | 'kitchens'
  | 'woodburners'
  | 'lounges'
  | 'awnings'
  | 'starlinks'
  | 'chairs'
  | 'firekits'
  | 'beachkits';

export interface FleetMetric {
  key: FleetKey;
  label: string;
  icon: string;
  /** Peak concurrent units needed on any single night */
  peak: number;
  /** Sum of unit-nights across all stays (usage pressure) */
  unitNights: number;
  /** Bookings that need at least one of this item */
  bookings: number;
  core?: boolean;
}

export interface CalendarStayChip {
  ref: string;
  name: string;
  color: string;
  tent: string;
  guests: number;
  delivery: boolean;
  kitUnits: number;
  kitSummary: string;
  icons: string[];
  title: string;
}

export interface CalendarJobChip {
  id: string;
  title: string;
  shortLabel: string;
  client: string;
  stage: string;
  stageLabel: string;
  type: string;
  typeLabel: string;
  confirmed: boolean;
  tents: number;
  guests: number;
  startIso: string;
  endIso: string;
  venue: string;
  quoteFormatted: string;
  color: string;
  tooltip: string;
}

export interface CalendarDay {
  iso: string;
  day: number;
  inMonth: boolean;
  isWeekend?: boolean;
  isToday?: boolean;
  weekIso?: string;
  stays: CalendarStayChip[];
  jobs?: CalendarJobChip[];
  demand: Partial<Record<FleetKey, number>>;
}

export interface OpsCalendar {
  year: number;
  month: number; // 1-12
  label: string;
  prev: string;
  next: string;
  days: CalendarDay[];
  metrics: FleetMetric[];
  tentMetrics: FleetMetric[];
  addonMetrics: FleetMetric[];
  stayCount: number;
  jobCount?: number;
}

const FLEET_META: Record<FleetKey, { label: string; icon: string; core?: boolean }> = {
  tents4: { label: '4M bell tents', icon: 'fa-campground', core: true },
  tents5: { label: '5M bell tents', icon: 'fa-campground', core: true },
  tents6: { label: '6M bell tents', icon: 'fa-campground', core: true },
  mattresses: { label: 'Beds / airframes', icon: 'fa-bed' },
  linen: { label: 'Linen sets', icon: 'fa-shirt' },
  pillows: { label: 'Pillows', icon: 'fa-cloud' },
  kitchens: { label: 'Cosy kitchens', icon: 'fa-kitchen-set' },
  woodburners: { label: 'Wood burners', icon: 'fa-fire-flame-curved' },
  lounges: { label: 'Living lounges', icon: 'fa-couch' },
  awnings: { label: 'Awnings', icon: 'fa-umbrella-beach' },
  starlinks: { label: 'Starlink kits', icon: 'fa-satellite-dish' },
  chairs: { label: 'Camp chairs', icon: 'fa-chair' },
  firekits: { label: 'Fire cooking', icon: 'fa-fire' },
  beachkits: { label: 'Beach kits', icon: 'fa-bucket' },
};

const FLEET_ORDER = Object.keys(FLEET_META) as FleetKey[];

const STAY_COLOR = '#F7BA1E';
const STAY_COLORS = [STAY_COLOR];

function emptyDemand(): Record<FleetKey, number> {
  return {
    tents4: 0,
    tents5: 0,
    tents6: 0,
    mattresses: 0,
    linen: 0,
    pillows: 0,
    kitchens: 0,
    woodburners: 0,
    lounges: 0,
    awnings: 0,
    starlinks: 0,
    chairs: 0,
    firekits: 0,
    beachkits: 0,
  };
}

function parseIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function toIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function qtyNumber(raw: string): number {
  const match = String(raw).match(/(\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : 1;
}

/** Count 4M / 5M / 6M tents from tentType strings like "5M Bell Tent" or "1×6M + 1×4M". */
export function tentSizeCounts(tentType: string): Pick<Record<FleetKey, number>, 'tents4' | 'tents5' | 'tents6'> {
  const counts = { tents4: 0, tents5: 0, tents6: 0 };
  const multi = [...String(tentType).matchAll(/(\d+)\s*[×x]\s*(\d)\s*M/gi)];
  if (multi.length) {
    for (const match of multi) {
      const qty = Number(match[1]) || 0;
      const size = match[2];
      if (size === '4') counts.tents4 += qty;
      else if (size === '5') counts.tents5 += qty;
      else if (size === '6') counts.tents6 += qty;
    }
    return counts;
  }
  const single = String(tentType).match(/(\d)\s*M/i);
  if (single) {
    const size = single[1];
    if (size === '4') counts.tents4 = 1;
    else if (size === '5') counts.tents5 = 1;
    else if (size === '6') counts.tents6 = 1;
  }
  return counts;
}

/** Physical kit units this booking needs while on site. */
export function bookingFleetDemand(booking: BookingRecord): Record<FleetKey, number> {
  const demand = emptyDemand();
  const tents = tentSizeCounts(booking.tentType);
  demand.tents4 = tents.tents4;
  demand.tents5 = tents.tents5;
  demand.tents6 = tents.tents6;

  const manifest = buildKitManifest(booking);
  for (const group of manifest.groups) {
    if (group.id === 'kitchen') demand.kitchens = 1;
    if (group.id === 'heat') demand.woodburners = 1;
    if (group.id === 'living') demand.lounges = 1;
    if (group.id === 'awning') demand.awnings = 1;
    if (group.id === 'tech') demand.starlinks = 1;
    if (group.id === 'fire') demand.firekits = 1;
    if (group.id === 'beach') demand.beachkits = 1;
    if (group.id === 'seating') {
      const chairs = group.lines.find((line) => line.sku === 'chairs');
      demand.chairs = chairs ? qtyNumber(chairs.qty) : booking.guests;
    }
    if (group.id === 'sleep') {
      for (const line of group.lines) {
        if (line.sku === 'mattress') demand.mattresses = qtyNumber(line.qty);
        if (line.sku === 'linen') demand.linen = qtyNumber(line.qty);
        if (line.sku === 'pillows') demand.pillows = qtyNumber(line.qty);
      }
    }
  }

  return demand;
}

export function shortTent(tentType: string): string {
  const multi = tentType.match(/^(\d+)\s*[×x]\s*(\d+\s*M)/i);
  if (multi) return `${multi[1]}×${multi[2].replace(/\s+/g, '')}`;
  const single = tentType.match(/(\d+\s*M)/i);
  if (single) return single[1].replace(/\s+/g, '');
  return tentType.slice(0, 8);
}

export function bookingStayChip(booking: BookingRecord, color: string): CalendarStayChip {
  const demand = bookingFleetDemand(booking);
  const diy = isDiyFulfillment(booking.fulfillment);
  const icons: string[] = [];
  const bits: string[] = [];
  let kitUnits = 0;

  for (const key of Object.keys(FLEET_META) as FleetKey[]) {
    const n = demand[key];
    if (!n) continue;
    kitUnits += n;
    icons.push(FLEET_META[key].icon);
    if (key === 'tents4') bits.push(n > 1 ? `${n}×4M` : '4M');
    else if (key === 'tents5') bits.push(n > 1 ? `${n}×5M` : '5M');
    else if (key === 'tents6') bits.push(n > 1 ? `${n}×6M` : '6M');
    else if (key === 'mattresses') bits.push(n > 1 ? `${n} beds` : 'beds');
    else if (key === 'kitchens') bits.push('kitchen');
    else if (key === 'woodburners') bits.push('burner');
    else if (key === 'lounges') bits.push('lounge');
    else if (key === 'starlinks') bits.push('Starlink');
    else if (key === 'awnings') bits.push('awning');
    else if (key === 'linen') bits.push('linen');
  }

  const name = booking.customerName.split(' ')[0] || booking.customerName;
  const tent = shortTent(booking.tentType);
  const kitSummary = bits.slice(0, 4).join(' · ');
  const title = [
    booking.customerName,
    tent,
    `${booking.guests} guests`,
    diy ? 'DIY pickup' : 'With delivery',
    kitSummary ? `${kitUnits} kit units: ${kitSummary}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    ref: booking.bookingRef,
    name,
    color,
    tent,
    guests: booking.guests,
    delivery: !diy,
    kitUnits,
    kitSummary,
    icons: icons.slice(0, 4),
    title,
  };
}

function nightsBetween(checkin: string, checkout: string): string[] {
  const start = parseIso(checkin);
  const end = parseIso(checkout);
  const nights: string[] = [];
  for (let cursor = new Date(start); cursor < end; cursor.setDate(cursor.getDate() + 1)) {
    nights.push(toIso(cursor));
  }
  return nights;
}

function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function buildOpsCalendar(
  bookings: BookingRecord[],
  year: number,
  month: number,
  opsStore?: OpsStore,
): OpsCalendar {
  const first = new Date(year, month - 1, 1);
  const last = new Date(year, month, 0);
  const startPad = (first.getDay() + 6) % 7; // Monday-first
  const label = first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const today = opsTodayIso();

  const prevDate = new Date(year, month - 2, 1);
  const nextDate = new Date(year, month, 1);

  const active = bookings.filter((booking) => {
    const inStart = parseIso(booking.checkinDate);
    const outEnd = parseIso(booking.checkoutDate);
    return inStart <= last && outEnd > first;
  });

  const jobChips = opsStore ? buildJobChips(opsStore, bookings) : [];
  const monthStartIso = toIso(first);
  const monthEndIso = toIso(last);
  const activeJobs = jobChips.filter((j) => j.startIso <= monthEndIso && j.endIso >= monthStartIso);

  const colorByRef = new Map<string, string>();
  active.forEach((booking, index) => {
    colorByRef.set(booking.bookingRef, STAY_COLORS[index % STAY_COLORS.length]);
  });

  const demandByDay = new Map<string, Record<FleetKey, number>>();
  const unitNights = emptyDemand();
  const bookingHits = emptyDemand();

  for (const booking of bookings) {
    const demand = bookingFleetDemand(booking);
    const nights = nightsBetween(booking.checkinDate, booking.checkoutDate);
    for (const key of FLEET_ORDER) {
      if (demand[key] > 0) bookingHits[key] += 1;
      unitNights[key] += demand[key] * nights.length;
    }
    for (const iso of nights) {
      const dayDemand = demandByDay.get(iso) || emptyDemand();
      for (const key of FLEET_ORDER) {
        dayDemand[key] += demand[key];
      }
      demandByDay.set(iso, dayDemand);
    }
  }

  const peaks = emptyDemand();
  for (const dayDemand of demandByDay.values()) {
    for (const key of FLEET_ORDER) {
      peaks[key] = Math.max(peaks[key], dayDemand[key] || 0);
    }
  }

  const metrics: FleetMetric[] = FLEET_ORDER.map((key) => ({
    key,
    label: FLEET_META[key].label,
    icon: FLEET_META[key].icon,
    peak: peaks[key],
    unitNights: unitNights[key],
    bookings: bookingHits[key],
    core: Boolean(FLEET_META[key].core),
  })).filter((metric) => metric.core || metric.peak > 0 || metric.bookings > 0);

  const tentMetrics = metrics.filter((metric) => metric.core);
  const addonMetrics = metrics.filter((metric) => !metric.core);

  const days: CalendarDay[] = [];
  const gridStart = new Date(year, month - 1, 1 - startPad);
  for (let i = 0; i < 42; i++) {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + i);
    const iso = toIso(date);
    const inMonth = date.getMonth() === month - 1;
    const dow = date.getDay();
    const stays = active
      .filter((booking) => booking.checkinDate <= iso && iso < booking.checkoutDate)
      .map((booking) =>
        bookingStayChip(booking, colorByRef.get(booking.bookingRef) || STAY_COLORS[0]),
      );
    const jobs = activeJobs.filter((j) => j.startIso <= iso && iso <= j.endIso);
    days.push({
      iso,
      day: date.getDate(),
      inMonth,
      isWeekend: dow === 0 || dow === 6,
      isToday: iso === today,
      weekIso: mondayOfIso(iso),
      stays,
      jobs,
      demand: demandByDay.get(iso) || {},
    });
    if (date > last && date.getDay() === 0 && days.length >= 35) break;
  }

  return {
    year,
    month,
    label,
    prev: monthKey(prevDate.getFullYear(), prevDate.getMonth() + 1),
    next: monthKey(nextDate.getFullYear(), nextDate.getMonth() + 1),
    days,
    metrics,
    tentMetrics,
    addonMetrics,
    stayCount: active.length,
    jobCount: activeJobs.length,
  };
}

export function parseMonthParam(value: string | null, fallback = new Date()): { year: number; month: number } {
  if (value && /^\d{4}-\d{2}$/.test(value)) {
    const [y, m] = value.split('-').map(Number);
    if (m >= 1 && m <= 12) return { year: y, month: m };
  }
  return { year: fallback.getFullYear(), month: fallback.getMonth() + 1 };
}

export function bookingLoadIcons(booking: BookingRecord): { icon: string; label: string }[] {
  const demand = bookingFleetDemand(booking);
  const icons: { icon: string; label: string }[] = [];
  for (const key of Object.keys(FLEET_META) as FleetKey[]) {
    if (demand[key] > 0) {
      icons.push({
        icon: FLEET_META[key].icon,
        label: demand[key] > 1 ? `${FLEET_META[key].label} ×${demand[key]}` : FLEET_META[key].label,
      });
    }
  }
  return icons;
}

export interface BookingPeekSummary {
  ref: string;
  name: string;
  email: string;
  phone: string;
  color: string;
  tent: string;
  tentFull: string;
  guests: number;
  nights: number;
  checkin: string;
  checkout: string;
  location: string;
  delivery: boolean;
  fulfillment: string;
  bedding: string;
  status: string;
  statusLabel: string;
  balanceDue: number;
  kitUnits: number;
  kit: { icon: string; label: string; qty: number }[];
  addons: string[];
}

export function buildBookingPeekMap(
  bookings: BookingRecord[],
  colorByRef?: Map<string, string>,
): Record<string, BookingPeekSummary> {
  const map: Record<string, BookingPeekSummary> = {};
  bookings.forEach((booking, index) => {
    const demand = bookingFleetDemand(booking);
    const diy = isDiyFulfillment(booking.fulfillment);
    const kit = (Object.keys(FLEET_META) as FleetKey[])
      .filter((key) => demand[key] > 0)
      .map((key) => ({
        icon: FLEET_META[key].icon,
        label: FLEET_META[key].label,
        qty: demand[key],
      }));
    const kitUnits = kit.reduce((sum, item) => sum + item.qty, 0);
    const status = deriveBookingStatus(booking);
    map[booking.bookingRef] = {
      ref: booking.bookingRef,
      name: booking.customerName,
      email: booking.customerEmail,
      phone: booking.customerPhone,
      color: colorByRef?.get(booking.bookingRef) || STAY_COLORS[index % STAY_COLORS.length],
      tent: shortTent(booking.tentType),
      tentFull: booking.tentType,
      guests: booking.guests,
      nights: booking.nights,
      checkin: booking.checkinDate,
      checkout: booking.checkoutDate,
      location: booking.campsiteLocation,
      delivery: !diy,
      fulfillment: booking.fulfillment,
      bedding: booking.beddingTier,
      status,
      statusLabel: statusLabel(status),
      balanceDue: booking.remainingBalance,
      kitUnits,
      kit,
      addons: booking.addons.map((addon) => addon.title),
    };
  });
  return map;
}

export interface YearMonthCapacity {
  month: number; // 1-12
  label: string;
  short: string;
  guestNights: number;
  stays: number;
  /** 0-100 relative to the year's busiest month */
  intensity: number;
}

export interface YearCapacity {
  year: number;
  months: YearMonthCapacity[];
  peakMonth: number;
  peakGuestNights: number;
  totalGuestNights: number;
}

/** Seasonal capacity map: guest-nights per month (summer should peak). */
export interface BookingSearchField {
  id: string;
  label: string;
  value: string;
}

export interface BookingSearchDoc {
  ref: string;
  name: string;
  email: string;
  phone: string;
  checkin: string;
  checkout: string;
  tent: string;
  location: string;
  status: string;
  statusLabel: string;
  balanceDue: number;
  total: number;
  delivery: boolean;
  guests: number;
  nights: number;
  bookingUrl: string;
  packListUrl: string;
  fields: BookingSearchField[];
}

function pushSearchField(fields: BookingSearchField[], id: string, label: string, value: string | number | undefined | null) {
  const text = String(value ?? '').trim();
  if (!text) return;
  fields.push({ id, label, value: text });
}

/** Full-text ops search index for Studio bookings desk. */
export function buildBookingSearchIndex(bookings: BookingRecord[]): BookingSearchDoc[] {
  return bookings.map((booking) => {
    const status = deriveBookingStatus(booking);
    const diy = isDiyFulfillment(booking.fulfillment);
    const demand = bookingFleetDemand(booking);
    const fields: BookingSearchField[] = [];

    pushSearchField(fields, 'ref', 'Booking ref', booking.bookingRef);
    pushSearchField(fields, 'name', 'Guest', booking.customerName);
    pushSearchField(fields, 'email', 'Email', booking.customerEmail);
    pushSearchField(fields, 'phone', 'Phone', booking.customerPhone);
    pushSearchField(fields, 'address', 'Address', booking.customerAddress);
    pushSearchField(fields, 'location', 'Campsite', booking.campsiteLocation);
    pushSearchField(fields, 'checkin', 'Check-in', booking.checkinDate);
    pushSearchField(fields, 'checkout', 'Check-out', booking.checkoutDate);
    pushSearchField(fields, 'guests', 'Guests', `${booking.guests} guests`);
    pushSearchField(fields, 'nights', 'Nights', `${booking.nights} nights`);
    pushSearchField(fields, 'tent', 'Tent', booking.tentType);
    pushSearchField(fields, 'bedding', 'Bedding', booking.beddingTier);
    pushSearchField(fields, 'fulfillment', 'Fulfillment', booking.fulfillment);
    pushSearchField(fields, 'mode', diy ? 'DIY' : 'Delivery', diy ? 'DIY depot pickup' : 'Delivery & pitching');
    pushSearchField(fields, 'status', 'Status', statusLabel(status));
    pushSearchField(fields, 'balance', 'Balance due', booking.remainingBalance > 0.01 ? `£${booking.remainingBalance.toFixed(2)}` : 'Settled');
    pushSearchField(fields, 'total', 'Booking total', `£${booking.totalRentalPrice.toFixed(2)}`);
    pushSearchField(fields, 'deposit', 'Deposit paid', `£${booking.totalPaidToday.toFixed(2)}`);
    pushSearchField(fields, 'security', 'Security hold', `£${booking.securityDeposit.toFixed(2)}`);
    pushSearchField(fields, 'balanceDate', 'Balance due date', booking.balanceDueDate);
    pushSearchField(fields, 'requests', 'Guest notes', booking.specialRequests);
    pushSearchField(fields, 'notes', 'Internal notes', booking.internalNotes);
    pushSearchField(fields, 'pitch', 'Pitch', booking.logistics?.pitchDetail);
    pushSearchField(fields, 'w3w', 'what3words', booking.logistics?.pitchW3w);
    pushSearchField(fields, 'access', 'Access notes', booking.logistics?.accessNotes);
    pushSearchField(fields, 'event', 'Event', booking.eventSlug);
    pushSearchField(fields, 'partner', 'Partner site', booking.partnerSiteKey);
    pushSearchField(fields, 'stripe', 'Stripe session', booking.stripeSessionId);
    pushSearchField(fields, 'plan', 'Payment plan', booking.paymentPlan);

    booking.addons.forEach((addon, index) => {
      pushSearchField(fields, `addon-${index}`, 'Add-on', addon.title);
    });

    (Object.keys(FLEET_META) as FleetKey[]).forEach((key) => {
      if (demand[key] > 0) {
        pushSearchField(fields, `kit-${key}`, 'Kit', `${FLEET_META[key].label} ×${demand[key]}`);
      }
    });

    if (booking.remainingBalance > 0.01) {
      pushSearchField(fields, 'due-tag', 'Payment', 'balance due unpaid outstanding');
    } else if (status === 'paid_in_full') {
      pushSearchField(fields, 'paid-tag', 'Payment', 'paid in full settled');
    }

    return {
      ref: booking.bookingRef,
      name: booking.customerName,
      email: booking.customerEmail,
      phone: booking.customerPhone,
      checkin: booking.checkinDate,
      checkout: booking.checkoutDate,
      tent: shortTent(booking.tentType),
      location: booking.campsiteLocation,
      status,
      statusLabel: statusLabel(status),
      balanceDue: booking.remainingBalance,
      total: booking.totalRentalPrice,
      delivery: !diy,
      guests: booking.guests,
      nights: booking.nights,
      bookingUrl: `/studio/bookings/${encodeURIComponent(booking.bookingRef)}`,
      packListUrl: `/studio/bookings/${encodeURIComponent(booking.bookingRef)}/pack-list`,
      fields,
    };
  });
}

export function buildYearCapacity(bookings: BookingRecord[], year: number): YearCapacity {
  const guestNights = Array.from({ length: 12 }, () => 0);
  const stays = Array.from({ length: 12 }, () => 0);
  const stayCounted = Array.from({ length: 12 }, () => new Set<string>());

  for (const booking of bookings) {
    const nights = nightsBetween(booking.checkinDate, booking.checkoutDate);
    for (const iso of nights) {
      const [y, m] = iso.split('-').map(Number);
      if (y !== year) continue;
      guestNights[m - 1] += Math.max(1, booking.guests || 1);
      stayCounted[m - 1].add(booking.bookingRef);
    }
  }

  for (let i = 0; i < 12; i++) stays[i] = stayCounted[i].size;
  const peakGuestNights = Math.max(1, ...guestNights);
  const labels = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const shorts = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const months: YearMonthCapacity[] = guestNights.map((value, index) => ({
    month: index + 1,
    label: labels[index],
    short: shorts[index],
    guestNights: value,
    stays: stays[index],
    intensity: Math.round((value / peakGuestNights) * 100),
  }));

  const peakMonth = months.reduce((best, month) => (month.guestNights > best.guestNights ? month : best), months[0]).month;

  return {
    year,
    months,
    peakMonth,
    peakGuestNights: Math.max(...guestNights),
    totalGuestNights: guestNights.reduce((sum, n) => sum + n, 0),
  };
}

// =========================================================
// Unified Year Matrix, Month Ops Jobs & Week Dispatch Engine
// =========================================================

export type CalendarViewMode = 'year' | 'month' | 'week';

export interface ParsedCalendarQuery {
  view: CalendarViewMode;
  year: number;
  month: number; // 1-12
  weekIso: string; // Monday YYYY-MM-DD
}

const JOB_CONFIRMED_COLOR = '#4F571A';
const JOB_PIPELINE_COLOR = '#7D6E23';

function addDaysIso(iso: string, days: number): string {
  const date = parseIso(iso);
  date.setDate(date.getDate() + days);
  return toIso(date);
}

/** Return the Monday (YYYY-MM-DD) of the week containing `iso`. */
export function mondayOfIso(iso: string): string {
  const date = parseIso(iso);
  const diff = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - diff);
  return toIso(date);
}

export function parseCalendarQuery(
  params: URLSearchParams,
  fallback = new Date(),
): ParsedCalendarQuery {
  const rawView = params.get('view');
  const rawYear = params.get('year');
  const rawMonth = params.get('month');
  const rawWeek = params.get('week');

  let view: CalendarViewMode = 'year';
  if (rawView === 'year' || rawView === 'month' || rawView === 'week') {
    view = rawView;
  } else if (rawWeek && /^\d{4}-\d{2}-\d{2}$/.test(rawWeek)) {
    view = 'week';
  } else if (rawMonth && /^\d{4}-\d{2}$/.test(rawMonth)) {
    view = 'month';
  }

  let year = fallback.getFullYear();
  let month = fallback.getMonth() + 1;
  let weekIso = mondayOfIso(toIso(fallback));

  if (rawYear && /^\d{4}$/.test(rawYear)) {
    year = Number(rawYear);
  }
  if (rawMonth && /^\d{4}-\d{2}$/.test(rawMonth)) {
    const parsed = parseMonthParam(rawMonth, fallback);
    year = parsed.year;
    month = parsed.month;
    if (!rawWeek) weekIso = mondayOfIso(`${year}-${String(month).padStart(2, '0')}-01`);
  }
  if (rawWeek && /^\d{4}-\d{2}-\d{2}$/.test(rawWeek)) {
    weekIso = mondayOfIso(rawWeek);
    const d = parseIso(weekIso);
    if (!rawYear && !rawMonth) {
      year = d.getFullYear();
      month = d.getMonth() + 1;
    }
  }

  return { view, year, month, weekIso };
}

function resolveJobRange(job: OpsJob): { startIso: string; endIso: string } | null {
  const anchor = job.setupDate || job.arrivalDate;
  if (!anchor || !/^\d{4}-\d{2}-\d{2}$/.test(anchor)) return null;
  const arrival = job.arrivalDate && /^\d{4}-\d{2}-\d{2}$/.test(job.arrivalDate) ? job.arrivalDate : anchor;
  const endCandidate =
    job.departureDate && /^\d{4}-\d{2}-\d{2}$/.test(job.departureDate) && job.departureDate >= anchor
      ? job.departureDate
      : addDaysIso(arrival, 1);
  return { startIso: anchor, endIso: endCandidate };
}

function cleanJobShortLabel(title: string, tents: number): string {
  const stripped = title.replace(/^\d{4}-\d{2}\s+/, '').trim();
  const base = stripped.length > 22 ? `${stripped.slice(0, 21)}…` : stripped;
  return tents > 0 ? `${base} · ${tents}t` : base;
}

export function buildJobChips(opsStore: OpsStore, bookings: BookingRecord[]): CalendarJobChip[] {
  const clientById = new Map(opsStore.clients.map((c) => [c.id, c.name]));
  const chips: CalendarJobChip[] = [];

  for (const job of opsStore.jobs) {
    if (job.stage === 'lost') continue;
    const range = resolveJobRange(job);
    if (!range) continue;
    const fin = jobFinancials(opsStore, job, bookings);
    const confirmed = job.stage === 'confirmed' || job.stage === 'closed';
    const client = clientById.get(job.clientId) || 'Unassigned client';
    const stageLabel = labelFor(JOB_STAGES, job.stage);
    const typeLabel = labelFor(JOB_TYPES, job.type);
    const quoteFormatted = formatGbp(fin.quoteTotal);

    chips.push({
      id: job.id,
      title: job.title,
      shortLabel: cleanJobShortLabel(job.title, fin.tents),
      client,
      stage: job.stage,
      stageLabel,
      type: job.type,
      typeLabel,
      confirmed,
      tents: fin.tents,
      guests: job.guests || 0,
      startIso: range.startIso,
      endIso: range.endIso,
      venue: job.venue || '',
      quoteFormatted,
      color: confirmed ? JOB_CONFIRMED_COLOR : JOB_PIPELINE_COLOR,
      tooltip: [
        job.title,
        `${typeLabel} (${stageLabel})`,
        `${range.startIso} → ${range.endIso}`,
        fin.tents > 0 ? `${fin.tents} tents` : '',
        job.venue || '',
      ]
        .filter(Boolean)
        .join(' · '),
    });
  }

  return chips.sort((a, b) => a.startIso.localeCompare(b.startIso));
}

export interface JobPeekSummary {
  id: string;
  title: string;
  client: string;
  stage: string;
  stageLabel: string;
  typeLabel: string;
  confirmed: boolean;
  startIso: string;
  arrivalIso: string;
  endIso: string;
  venue: string;
  tents: number;
  guests: number;
  quoteTotal: number;
  paidToDate: number;
  stillToCollect: number;
  url: string;
}

export function buildJobPeekMap(
  opsStore: OpsStore,
  bookings: BookingRecord[],
): Record<string, JobPeekSummary> {
  const clientById = new Map(opsStore.clients.map((c) => [c.id, c.name]));
  const map: Record<string, JobPeekSummary> = {};

  for (const job of opsStore.jobs) {
    if (job.stage === 'lost') continue;
    const range = resolveJobRange(job);
    if (!range) continue;
    const fin = jobFinancials(opsStore, job, bookings);
    map[job.id] = {
      id: job.id,
      title: job.title,
      client: clientById.get(job.clientId) || 'Unassigned client',
      stage: job.stage,
      stageLabel: labelFor(JOB_STAGES, job.stage),
      typeLabel: labelFor(JOB_TYPES, job.type),
      confirmed: job.stage === 'confirmed' || job.stage === 'closed',
      startIso: range.startIso,
      arrivalIso: job.arrivalDate || range.startIso,
      endIso: range.endIso,
      venue: job.venue || '',
      tents: fin.tents,
      guests: job.guests || 0,
      quoteTotal: fin.quoteTotal,
      paidToDate: fin.paidToDate,
      stillToCollect: fin.stillToCollect,
      url: `/studio/ops/jobs/${encodeURIComponent(job.id)}`,
    };
  }
  return map;
}

export interface YearMatrixDay {
  day: number; // 1-31
  valid: boolean;
  iso: string;
  isWeekend: boolean;
  isToday: boolean;
  weekIso: string;
}

export interface YearMatrixBar {
  id: string;
  kind: 'stay' | 'job';
  label: string;
  tooltip: string;
  startDay: number; // 1-31
  endDay: number; // 1-31 (inclusive)
  span: number;
  lane: number; // 0-indexed
  continuesLeft: boolean;
  continuesRight: boolean;
  color: string;
  confirmed?: boolean;
  tents: number;
  refOrId: string;
}

export interface YearMatrixMonth {
  month: number; // 1-12
  label: string;
  short: string;
  monthParam: string; // YYYY-MM
  daysInMonth: number;
  days: YearMatrixDay[];
  bars: YearMatrixBar[];
  laneCount: number;
  stayCount: number;
  jobCount: number;
  peakTents: number;
}

export interface YearMatrixCalendar {
  year: number;
  prevYear: number;
  nextYear: number;
  months: YearMatrixMonth[];
  totalStays: number;
  totalJobs: number;
  peakTents: number;
  availableYears: number[];
}

interface RawBar {
  id: string;
  kind: 'stay' | 'job';
  label: string;
  tooltip: string;
  startIso: string;
  endIso: string; // inclusive last day shown on bar
  color: string;
  confirmed?: boolean;
  tents: number;
  refOrId: string;
}

function totalTentsForBooking(booking: BookingRecord): number {
  const t = tentSizeCounts(booking.tentType);
  return Math.max(1, t.tents4 + t.tents5 + t.tents6);
}

export function buildYearMatrixCalendar(
  bookings: BookingRecord[],
  opsStore: OpsStore,
  year: number,
  today = opsTodayIso(),
): YearMatrixCalendar {
  const labels = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  const shorts = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const jobChips = buildJobChips(opsStore, bookings);

  // Collect all years present in data so the UI can surface quick-jump year pills
  const yearSet = new Set<number>([year, parseIso(today).getFullYear()]);
  bookings.forEach((b) => {
    if (b.checkinDate) yearSet.add(parseIso(b.checkinDate).getFullYear());
    if (b.checkoutDate) yearSet.add(parseIso(b.checkoutDate).getFullYear());
  });
  jobChips.forEach((j) => {
    yearSet.add(parseIso(j.startIso).getFullYear());
    yearSet.add(parseIso(j.endIso).getFullYear());
  });
  const availableYears = [...yearSet].filter((y) => Number.isFinite(y) && y >= 2024 && y <= 2035).sort((a, b) => a - b);

  const rawBars: RawBar[] = [];

  for (const booking of bookings) {
    if (!booking.checkinDate || !booking.checkoutDate) continue;
    const lastNightIso = addDaysIso(booking.checkoutDate, -1);
    const endIso = lastNightIso >= booking.checkinDate ? lastNightIso : booking.checkinDate;
    const firstName = booking.customerName.split(' ')[0] || booking.customerName;
    const tent = shortTent(booking.tentType);
    const tents = totalTentsForBooking(booking);
    rawBars.push({
      id: `stay:${booking.bookingRef}`,
      kind: 'stay',
      label: `${firstName} · ${tent}`,
      tooltip: `${booking.customerName} · ${tent} · ${booking.guests}g · ${booking.checkinDate} → ${booking.checkoutDate}`,
      startIso: booking.checkinDate,
      endIso,
      color: STAY_COLOR,
      tents,
      refOrId: booking.bookingRef,
    });
  }

  for (const job of jobChips) {
    rawBars.push({
      id: `job:${job.id}`,
      kind: 'job',
      label: job.shortLabel,
      tooltip: job.tooltip,
      startIso: job.startIso,
      endIso: job.endIso,
      color: job.color,
      confirmed: job.confirmed,
      tents: job.tents,
      refOrId: job.id,
    });
  }

  const seenStaysInYear = new Set<string>();
  const seenJobsInYear = new Set<string>();
  let yearPeakTents = 0;

  const months: YearMatrixMonth[] = [];

  for (let m = 1; m <= 12; m++) {
    const daysInMonth = new Date(year, m, 0).getDate();
    const monthStartIso = `${year}-${String(m).padStart(2, '0')}-01`;
    const monthEndIso = `${year}-${String(m).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;

    const days: YearMatrixDay[] = Array.from({ length: 31 }, (_, idx) => {
      const day = idx + 1;
      if (day > daysInMonth) {
        return { day, valid: false, iso: '', isWeekend: false, isToday: false, weekIso: '' };
      }
      const iso = `${year}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const dow = new Date(year, m - 1, day).getDay();
      return {
        day,
        valid: true,
        iso,
        isWeekend: dow === 0 || dow === 6,
        isToday: iso === today,
        weekIso: mondayOfIso(iso),
      };
    });

    // Clip all bars overlapping this month
    const overlapping = rawBars
      .filter((bar) => bar.startIso <= monthEndIso && bar.endIso >= monthStartIso)
      .map((bar) => {
        const clippedStart = bar.startIso < monthStartIso ? monthStartIso : bar.startIso;
        const clippedEnd = bar.endIso > monthEndIso ? monthEndIso : bar.endIso;
        const startDay = Number(clippedStart.slice(8, 10));
        const endDay = Number(clippedEnd.slice(8, 10));
        return {
          ...bar,
          startDay,
          endDay,
          span: Math.max(1, endDay - startDay + 1),
          continuesLeft: bar.startIso < monthStartIso,
          continuesRight: bar.endIso > monthEndIso,
        };
      })
      .sort((a, b) => a.startDay - b.startDay || b.span - a.span || a.label.localeCompare(b.label));

    // Greedy interval lane packing so overlapping bars stack cleanly
    const laneEndDay: number[] = [];
    const bars: YearMatrixBar[] = [];
    const tentsPerDay = new Array<number>(daysInMonth + 1).fill(0);
    const monthStays = new Set<string>();
    const monthJobs = new Set<string>();

    for (const item of overlapping) {
      let lane = laneEndDay.findIndex((end) => end < item.startDay);
      if (lane === -1) {
        lane = laneEndDay.length;
        laneEndDay.push(item.endDay);
      } else {
        laneEndDay[lane] = item.endDay;
      }

      if (item.kind === 'stay') {
        monthStays.add(item.refOrId);
        seenStaysInYear.add(item.refOrId);
      } else {
        monthJobs.add(item.refOrId);
        seenJobsInYear.add(item.refOrId);
      }

      for (let d = item.startDay; d <= item.endDay; d++) {
        tentsPerDay[d] += item.tents;
      }

      bars.push({
        id: `${item.id}:${m}`,
        kind: item.kind,
        label: item.label,
        tooltip: item.tooltip,
        startDay: item.startDay,
        endDay: item.endDay,
        span: item.span,
        lane,
        continuesLeft: item.continuesLeft,
        continuesRight: item.continuesRight,
        color: item.color,
        confirmed: item.confirmed,
        tents: item.tents,
        refOrId: item.refOrId,
      });
    }

    const peakTents = Math.max(0, ...tentsPerDay);
    yearPeakTents = Math.max(yearPeakTents, peakTents);

    months.push({
      month: m,
      label: labels[m - 1],
      short: shorts[m - 1],
      monthParam: monthKey(year, m),
      daysInMonth,
      days,
      bars,
      laneCount: Math.max(1, laneEndDay.length),
      stayCount: monthStays.size,
      jobCount: monthJobs.size,
      peakTents,
    });
  }

  return {
    year,
    prevYear: year - 1,
    nextYear: year + 1,
    months,
    totalStays: seenStaysInYear.size,
    totalJobs: seenJobsInYear.size,
    peakTents: yearPeakTents,
    availableYears,
  };
}

export interface WeekStayItem {
  chip: CalendarStayChip;
  role: 'Check-in' | 'On site' | 'Check-out';
}

export interface WeekJobItem {
  chip: CalendarJobChip;
  role: 'Setup' | 'Arrival' | 'On site' | 'Strike';
}

export interface WeekCalendarDay {
  iso: string;
  dowShort: string;
  dateLabel: string;
  isWeekend: boolean;
  isToday: boolean;
  stays: WeekStayItem[];
  jobs: WeekJobItem[];
  totalTents: number;
  kitCount: number;
}

export interface WeekCalendar {
  startIso: string;
  endIso: string;
  label: string;
  prevWeekIso: string;
  nextWeekIso: string;
  monthParam: string;
  year: number;
  days: WeekCalendarDay[];
  stayCount: number;
  jobCount: number;
  peakTents: number;
}

export function buildWeekCalendar(
  bookings: BookingRecord[],
  opsStore: OpsStore,
  anchorIso: string,
  today = opsTodayIso(),
): WeekCalendar {
  const startIso = mondayOfIso(anchorIso);
  const endIso = addDaysIso(startIso, 6);
  const prevWeekIso = addDaysIso(startIso, -7);
  const nextWeekIso = addDaysIso(startIso, 7);

  const startDate = parseIso(startIso);
  const endDate = parseIso(endIso);
  const startFmt = startDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const endFmt = endDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const label = `${startFmt} – ${endFmt}`;

  const jobChips = buildJobChips(opsStore, bookings);
  const jobById = new Map(opsStore.jobs.map((j) => [j.id, j]));
  const dowLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  const seenStays = new Set<string>();
  const seenJobs = new Set<string>();
  let peakTents = 0;

  const days: WeekCalendarDay[] = Array.from({ length: 7 }, (_, i) => {
    const iso = addDaysIso(startIso, i);
    const d = parseIso(iso);
    const dateLabel = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const isWeekend = i >= 5;

    const stays: WeekStayItem[] = [];
    let stayTents = 0;
    let kitCount = 0;

    for (const booking of bookings) {
      if (booking.checkinDate <= iso && iso <= booking.checkoutDate) {
        const role: WeekStayItem['role'] =
          iso === booking.checkinDate
            ? 'Check-in'
            : iso === booking.checkoutDate
              ? 'Check-out'
              : 'On site';
        const chip = bookingStayChip(booking, STAY_COLOR);
        stays.push({ chip, role });
        seenStays.add(booking.bookingRef);
        if (role !== 'Check-out') {
          stayTents += totalTentsForBooking(booking);
          kitCount += chip.kitUnits;
        }
      }
    }

    const jobs: WeekJobItem[] = [];
    let jobTents = 0;
    for (const chip of jobChips) {
      if (chip.startIso <= iso && iso <= chip.endIso) {
        const raw = jobById.get(chip.id);
        let role: WeekJobItem['role'] = 'On site';
        if (raw?.setupDate && iso === raw.setupDate && iso !== raw.arrivalDate) {
          role = 'Setup';
        } else if (iso === (raw?.arrivalDate || chip.startIso)) {
          role = 'Arrival';
        } else if (iso === chip.endIso && chip.endIso !== chip.startIso) {
          role = 'Strike';
        }
        jobs.push({ chip, role });
        seenJobs.add(chip.id);
        jobTents += chip.tents;
      }
    }

    const totalTents = stayTents + jobTents;
    peakTents = Math.max(peakTents, totalTents);

    return {
      iso,
      dowShort: dowLabels[i],
      dateLabel,
      isWeekend,
      isToday: iso === today,
      stays,
      jobs,
      totalTents,
      kitCount,
    };
  });

  return {
    startIso,
    endIso,
    label,
    prevWeekIso,
    nextWeekIso,
    monthParam: monthKey(startDate.getFullYear(), startDate.getMonth() + 1),
    year: startDate.getFullYear(),
    days,
    stayCount: seenStays.size,
    jobCount: seenJobs.size,
    peakTents,
  };
}

