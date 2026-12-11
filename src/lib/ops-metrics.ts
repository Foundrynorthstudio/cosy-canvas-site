import type { BookingRecord } from './booking';
import { deriveBookingStatus } from './booking';
import { bookingFleetDemand, type FleetKey } from './booking-ops-calendar';
import { derivedSkuCounts, usableQtyForItem } from './ops-assets';
import {
  COMMITTED_STAGES,
  INVOICED_TYPES,
  LIVE_STAGES,
  SITE_VISIT_CHECKS,
  type JobStage,
  type OpsSiteVisit,
  type OpsInventoryItem,
  type OpsJob,
  type OpsPayment,
  type OpsQuoteLine,
  type OpsRate,
  type OpsStore,
  type OpsTask,
  type RateSize,
} from './ops-types';

/** Kit due back this many weeks before the balance date on organiser-paid jobs. */
export const BALANCE_WEEKS_BEFORE_ARRIVAL = 8;
/** Pitch spacing assumed for a 5m bell including guy lines, for "tents that fit". */
export const FIVE_M_PITCH_METRES = 8;
/** Order lead time used to turn a shortfall date into an "order by" date. */
export const ORDER_LEAD_DAYS = 28;

// ---------- dates & money ----------

export function todayIso(): string {
  const now = new Date();
  return toIso(now);
}

function toIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(iso: string, days: number): string {
  if (!iso) return '';
  const date = parseIso(iso);
  date.setDate(date.getDate() + days);
  return toIso(date);
}

export function daysBetween(fromIso: string, toIsoDate: string): number {
  if (!fromIso || !toIsoDate) return 0;
  return Math.round((parseIso(toIsoDate).getTime() - parseIso(fromIso).getTime()) / 86400000);
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Sat 14 Aug 2027". Built by hand so server runtimes with different ICU data agree. */
export function formatDate(iso: string, withYear = true): string {
  if (!iso) return '—';
  const date = parseIso(iso);
  const base = `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return withYear ? `${base} ${date.getFullYear()}` : base;
}

export function formatGbp(value: number, pence = false): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    minimumFractionDigits: pence ? 2 : 0,
    maximumFractionDigits: pence ? 2 : 0,
  }).format(Number(value) || 0);
}

const round2 = (value: number) => Math.round(value * 100) / 100;

// ---------- quotes & financials ----------

export function jobNights(job: OpsJob): number {
  if (!job.arrivalDate || !job.departureDate) return 1;
  return Math.max(1, daysBetween(job.arrivalDate, job.departureDate));
}

export function rateUnitPrice(rate: OpsRate | undefined, nights: number): number {
  if (!rate) return 0;
  if (rate.pricingMode === 'package') return rate.packagePrice;
  return rate.firstNight + rate.extraNight * Math.max(0, nights - 1);
}

export interface QuoteLineView {
  line: OpsQuoteLine;
  rate: OpsRate | undefined;
  size: RateSize | '';
  pricePerTent: number;
  total: number;
  guests: number;
  basis: string;
}

export function quoteLineViews(store: OpsStore, job: OpsJob): QuoteLineView[] {
  const nights = jobNights(job);
  return store.quoteLines
    .filter((line) => line.jobId === job.id)
    .map((line) => {
      const rate = store.rates.find((entry) => entry.id === line.rateId);
      const ratePrice = rateUnitPrice(rate, nights);
      const pricePerTent = line.priceOverride ?? ratePrice;
      const basis =
        line.priceOverride != null
          ? 'Price override'
          : rate?.pricingMode === 'package'
            ? `Package · ${rate.packageNights || '—'} nights`
            : `${nights} night${nights === 1 ? '' : 's'}`;
      return {
        line,
        rate,
        size: rate?.size ?? '',
        pricePerTent,
        total: round2(pricePerTent * line.tents),
        guests: (rate?.guestsPerTent ?? 0) * line.tents,
        basis,
      };
    });
}

function activeGuestBookings(bookings: BookingRecord[]): BookingRecord[] {
  return bookings.filter((booking) => {
    const status = deriveBookingStatus(booking);
    return status !== 'cancelled' && status !== 'refunded';
  });
}

export function jobLinkSlug(job: OpsJob): string {
  return (job.eventSlug || job.weddingSite?.slug || '').trim().toLowerCase();
}

/** Direct-invoiced jobs (e.g. Gravel North) are billed to the organiser and never release their allocation. */
export function isDirectInvoicedJob(job: OpsJob): boolean {
  return INVOICED_TYPES.includes(job.type) && !jobLinkSlug(job);
}

/** Effective release date for a guest-booked job. Blank for direct-invoiced jobs. */
export function jobReleaseDate(job: OpsJob): string {
  if (isDirectInvoicedJob(job)) return '';
  return (job.releaseDate || job.weddingSite?.bookingsClose || '').trim();
}

/** True when a job's release date has passed and only paid linked bookings should count. */
export function isJobReleased(job: OpsJob, asOf = todayIso()): boolean {
  const releaseDate = jobReleaseDate(job);
  return Boolean(releaseDate && asOf > releaseDate);
}

export function linkedGuestBookings(job: OpsJob, bookings: BookingRecord[]): BookingRecord[] {
  const slug = jobLinkSlug(job);
  if (!slug) return [];
  return activeGuestBookings(bookings).filter((booking) => (booking.eventSlug || '').trim().toLowerCase() === slug);
}

export interface JobAllocationSummary {
  linkedSlug: string;
  canRelease: boolean;
  releaseDate: string;
  released: boolean;
  allocatedTents: number;
  bookedTents: number;
  remainingTents: number;
  overBy: number;
  effectiveTents: number;
}

export function paymentSignedAmount(payment: OpsPayment): number {
  return payment.type === 'refund' ? -Math.abs(payment.amount) : payment.amount;
}

export interface JobFinancials {
  lines: QuoteLineView[];
  nights: number;
  linesTotal: number;
  discount: number;
  fees: number;
  linkedGuestRevenue: number;
  linkedGuestOutstanding: number;
  linkedGuestTents: number;
  linkedGuestCount: number;
  quoteTotal: number;
  tents: number;
  tentsBySize: Record<RateSize, number>;
  tentsAreEstimate: boolean;
  sleeps: number;
  depositAmount: number;
  balanceAmount: number;
  invoiced: number;
  paidToDate: number;
  stillToCollect: number;
  commissionAmount: number;
  profit: number;
  margin: number;
  balanceDueDate: string;
  daysToGo: number | null;
}

export function jobFinancials(store: OpsStore, job: OpsJob, bookings: BookingRecord[] = []): JobFinancials {
  const lines = quoteLineViews(store, job);
  const linesTotal = round2(lines.reduce((sum, line) => sum + line.total, 0));
  const discount = round2((linesTotal * (job.discountPct || 0)) / 100);
  const fees = round2((job.deliveryFee || 0) + (job.logisticsFee || 0) + (job.extras || 0));

  const guests = linkedGuestBookings(job, bookings);
  const linkedGuestRevenue = round2(guests.reduce((sum, booking) => sum + (booking.totalRentalPrice || 0), 0));
  const linkedGuestOutstanding = round2(guests.reduce((sum, booking) => sum + Math.max(0, booking.remainingBalance || 0), 0));
  const quotedBySize: Record<RateSize, number> = { '4m': 0, '5m': 0, '6m': 0 };
  for (const line of lines) if (line.size) quotedBySize[line.size] += line.line.tents;
  const bookedBySize: Record<RateSize, number> = { '4m': 0, '5m': 0, '6m': 0 };
  let linkedGuestTents = 0;
  for (const booking of guests) {
    const demand = bookingFleetDemand(booking);
    bookedBySize['4m'] += demand.tents4;
    bookedBySize['5m'] += demand.tents5;
    bookedBySize['6m'] += demand.tents6;
    linkedGuestTents += demand.tents4 + demand.tents5 + demand.tents6;
  }
  const released = isJobReleased(job);
  const tentsBySize: Record<RateSize, number> = {
    '4m': released ? bookedBySize['4m'] : Math.max(quotedBySize['4m'], bookedBySize['4m']),
    '5m': released ? bookedBySize['5m'] : Math.max(quotedBySize['5m'], bookedBySize['5m']),
    '6m': released ? bookedBySize['6m'] : Math.max(quotedBySize['6m'], bookedBySize['6m']),
  };

  const lineTents = lines.reduce((sum, line) => sum + line.line.tents, 0);
  const allocatedBase = lineTents || job.tentsEstimate || 0;
  const tentsAreEstimate = !released && lineTents === 0 && linkedGuestTents === 0 && job.tentsEstimate > 0;
  const tents = released ? linkedGuestTents : Math.max(allocatedBase, linkedGuestTents);

  const quoteTotal = round2(linesTotal - discount + fees + linkedGuestRevenue);
  const opsQuote = round2(quoteTotal - linkedGuestRevenue);
  const payments = store.payments.filter((payment) => payment.jobId === job.id);
  const invoiced = round2(payments.reduce((sum, payment) => sum + paymentSignedAmount(payment), 0));
  const paidToDate = round2(
    payments.filter((payment) => payment.paidDate).reduce((sum, payment) => sum + paymentSignedAmount(payment), 0),
  );
  const stillToCollect = round2(Math.max(0, opsQuote - paidToDate) + linkedGuestOutstanding);
  const depositAmount = round2((opsQuote * (job.depositPct || 0)) / 100);
  const commissionAmount = round2((quoteTotal * (job.commissionPct || 0)) / 100);
  const profit = round2(quoteTotal - (job.estimatedCosts || 0) - commissionAmount);
  const balanceDueDate =
    job.balanceDueOverride || (job.arrivalDate ? addDays(job.arrivalDate, -BALANCE_WEEKS_BEFORE_ARRIVAL * 7) : '');
  const daysToGo = job.arrivalDate ? daysBetween(todayIso(), job.arrivalDate) : null;

  return {
    lines,
    nights: jobNights(job),
    linesTotal,
    discount,
    fees,
    linkedGuestRevenue,
    linkedGuestOutstanding,
    linkedGuestTents,
    linkedGuestCount: guests.length,
    quoteTotal,
    tents,
    tentsBySize,
    tentsAreEstimate,
    sleeps: lines.reduce((sum, line) => sum + line.guests, 0),
    depositAmount,
    balanceAmount: round2(Math.max(0, opsQuote - depositAmount)),
    invoiced,
    paidToDate,
    stillToCollect,
    commissionAmount,
    profit,
    margin: quoteTotal > 0 ? profit / quoteTotal : 0,
    balanceDueDate,
    daysToGo,
  };
}

// ---------- job windows, van load ----------

export function jobWindow(job: OpsJob): { start: string; end: string } | null {
  const start = job.setupDate || job.arrivalDate;
  const end = job.takedownDate || job.departureDate || job.arrivalDate || start;
  if (!start) return null;
  return { start, end: end && end >= start ? end : start };
}

export interface VanLoad {
  miles: number;
  roundTrip: number;
  tents: number;
  setupLabel: string;
  setupLeadDays: number;
  summary: string;
}

export function vanLoad(job: OpsJob, fin: JobFinancials): VanLoad {
  const miles = job.milesFromBase || 0;
  const setupLeadDays = job.setupDate && job.arrivalDate ? Math.max(0, daysBetween(job.setupDate, job.arrivalDate)) : 0;
  const setupLabel = job.setupDate ? formatDate(job.setupDate, false) : 'Set-up TBC';
  const bits = [
    miles ? `${miles} mi from Falkirk` : 'Miles TBC',
    `${fin.tents}${fin.tentsAreEstimate ? '~' : ''} tent${fin.tents === 1 ? '' : 's'}`,
    job.setupDate ? `set-up ${setupLabel}${setupLeadDays ? ` (${setupLeadDays}d before)` : ''}` : 'set-up TBC',
  ];
  return { miles, roundTrip: miles * 2, tents: fin.tents, setupLabel, setupLeadDays, summary: bits.join(' · ') };
}

// ---------- payments ----------

export type PaymentStatus = 'paid' | 'overdue' | 'due_soon' | 'sent' | 'draft';

export function paymentStatus(payment: OpsPayment, today = todayIso()): PaymentStatus {
  if (payment.paidDate) return 'paid';
  if (payment.dueDate && payment.dueDate < today) return 'overdue';
  if (payment.dueDate && daysBetween(today, payment.dueDate) <= 14) return 'due_soon';
  if (payment.sentAt || payment.stripeInvoiceId || payment.checkoutUrl || payment.invoiceDate) return 'sent';
  return 'draft';
}

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  paid: 'Paid',
  overdue: 'Overdue',
  due_soon: 'Due soon',
  sent: 'Sent',
  draft: 'Not sent',
};

export const PAYMENT_STATUS_CLASS: Record<PaymentStatus, string> = {
  paid: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  overdue: 'bg-red-100 text-red-800 border-red-200',
  due_soon: 'bg-amber-100 text-amber-900 border-amber-200',
  sent: 'bg-sky-100 text-sky-900 border-sky-200',
  draft: 'bg-stone-100 text-stone-600 border-stone-200',
};

export function unpaidPayments(store: OpsStore): OpsPayment[] {
  return store.payments
    .filter((payment) => !payment.paidDate && payment.type !== 'refund')
    .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
}

// ---------- tasks ----------

export function taskDueDate(task: OpsTask, job: OpsJob | undefined): string {
  if (task.dueDateOverride) return task.dueDateOverride;
  if (task.weeksBeforeArrival != null && job?.arrivalDate) return addDays(job.arrivalDate, -task.weeksBeforeArrival * 7);
  return task.baseDueDate;
}

export function isTaskOverdue(task: OpsTask, job: OpsJob | undefined, today = todayIso()): boolean {
  if (task.status === 'done') return false;
  const due = taskDueDate(task, job);
  return Boolean(due && due < today);
}

// ---------- next steps ----------

export type NextActionId =
  | 'stage:quote'
  | 'stage:agreement_sent'
  | 'stage:confirmed'
  | 'stage:closed'
  | 'create-deposit'
  | 'create-balance'
  | 'create-site-visit'
  | 'spawn-tasks'
  | 'crm-handoff'
  | 'email:et-agreement'
  | 'email:et-site-visit'
  | 'email:et-guest-page'
  | 'email:et-thank-you'
  | 'anchor:quote'
  | 'anchor:wedding-site';

export interface NextAction {
  id: NextActionId;
  label: string;
}

export interface NextStep {
  text: string;
  actions: NextAction[];
}

export function nextStep(store: OpsStore, job: OpsJob, fin: JobFinancials): NextStep {
  const payments = store.payments.filter((payment) => payment.jobId === job.id);
  const hasDeposit = payments.some((payment) => payment.type === 'deposit');
  const hasBalance = payments.some((payment) => payment.type === 'balance');
  const hasVisit = store.siteVisits.some((visit) => visit.jobId === job.id);
  const hasTasks = store.tasks.some((task) => task.jobId === job.id);
  const invoiced = INVOICED_TYPES.includes(job.type) && !job.eventSlug;
  const isWedding = job.type === 'wedding';
  const actions: NextAction[] = [];

  switch (job.stage) {
    case 'enquiry':
      if (!fin.lines.length) actions.push({ id: 'anchor:quote', label: 'Build the quote' });
      actions.push({ id: 'stage:quote', label: 'Mark quote sent' });
      return {
        text: 'Reply within 24 hours on a weekday. Get names, dates, venue, guest numbers, tent sizes, furnishing level and budget. Then build the quote.',
        actions,
      };
    case 'quote':
      actions.push({ id: 'email:et-agreement', label: 'Draft agreement email' });
      actions.push({ id: 'stage:agreement_sent', label: 'Mark agreement sent' });
      return { text: 'Chase the quote. When they say yes, send the written agreement.', actions };
    case 'agreement_sent':
      if (invoiced && !hasDeposit) actions.push({ id: 'create-deposit', label: `Create deposit (${job.depositPct}%)` });
      if (!hasTasks) actions.push({ id: 'spawn-tasks', label: 'Spawn checklist tasks' });
      actions.push({ id: 'stage:confirmed', label: 'They agreed — confirm' });
      return {
        text: invoiced
          ? 'Send the written agreement and ask for "We agree" by email. Send the deposit invoice (due in 14 days). Public sector: ask about supplier set-up and PO number now.'
          : 'Send the written agreement and ask for "We agree" by email.',
        actions,
      };
    case 'confirmed':
      if (!hasTasks) actions.push({ id: 'spawn-tasks', label: 'Spawn checklist tasks' });
      if (!hasVisit) actions.push({ id: 'create-site-visit', label: 'Create site visit' });
      if (!hasVisit) actions.push({ id: 'email:et-site-visit', label: 'Draft site-visit email' });
      if (invoiced && !hasDeposit) actions.push({ id: 'create-deposit', label: `Create deposit (${job.depositPct}%)` });
      if (invoiced && !hasBalance) actions.push({ id: 'create-balance', label: 'Create balance payment' });
      if (isWedding) {
        actions.push({ id: 'anchor:wedding-site', label: job.weddingSite?.externalUrl ? 'Wedding site link' : 'Attach wedding site link' });
        if (job.weddingSite?.externalUrl) actions.push({ id: 'email:et-guest-page', label: 'Draft guest-page email' });
      }
      actions.push({ id: 'stage:closed', label: 'Close job' });
      return {
        text: hasVisit
          ? 'Work the checklist: final numbers 8 weeks out, kit allocations, crew and vans.'
          : 'Book the site visit for 3 to 6 months before. Email the client for anything missing in the venue and contact fields first.',
        actions,
      };
    case 'closed':
      actions.push({ id: 'email:et-thank-you', label: 'Draft thank-you email' });
      if (!job.crmHandoffAt) actions.push({ id: 'crm-handoff', label: 'Send summary to guest CRM' });
      return { text: 'Done. Damage deposits returned, extras invoiced, review and photos requested?', actions };
    default:
      return { text: 'Lost. Note why in the job notes so we learn from it.', actions };
  }
}

// ---------- dashboard ----------

export interface OpsKpis {
  liveJobs: number;
  pipelineValue: number;
  netOfCommission: number;
  stillToCollect: number;
  tentsInPlay: number;
  overdueAmount: number;
  overdueCount: number;
}

export function opsKpis(store: OpsStore, bookings: BookingRecord[]): OpsKpis {
  const live = store.jobs.filter((job) => LIVE_STAGES.includes(job.stage));
  let pipelineValue = 0;
  let commission = 0;
  let stillToCollect = 0;
  let tentsInPlay = 0;
  for (const job of live) {
    const fin = jobFinancials(store, job, bookings);
    pipelineValue += fin.quoteTotal;
    commission += fin.commissionAmount;
    stillToCollect += fin.stillToCollect;
    tentsInPlay += fin.tents;
  }
  const today = todayIso();
  const overdue = unpaidPayments(store).filter((payment) => paymentStatus(payment, today) === 'overdue');
  return {
    liveJobs: live.length,
    pipelineValue: round2(pipelineValue),
    netOfCommission: round2(pipelineValue - commission),
    stillToCollect: round2(stillToCollect),
    tentsInPlay,
    overdueAmount: round2(overdue.reduce((sum, payment) => sum + payment.amount, 0)),
    overdueCount: overdue.length,
  };
}

// ---------- inventory, capacity, buy list ----------

const SIZE_FLEET: Record<RateSize, FleetKey> = { '4m': 'tents4', '5m': 'tents5', '6m': 'tents6' };

function itemForFleet(store: OpsStore, key: FleetKey): OpsInventoryItem | undefined {
  return store.inventory.find((item) => item.fleetKey === key);
}

/** Kit a job itself allocates per inventory item: explicit allocations, falling back to quoted/estimated tents. */
export function jobItemDemand(store: OpsStore, job: OpsJob, _bookings: BookingRecord[] = []): Map<string, number> {
  const demand = new Map<string, number>();
  for (const allocation of store.allocations) {
    if (allocation.jobId !== job.id || allocation.returned) continue;
    demand.set(allocation.itemId, (demand.get(allocation.itemId) || 0) + allocation.qty);
  }
  const lines = quoteLineViews(store, job);
  const quotedBySize: Record<RateSize, number> = { '4m': 0, '5m': 0, '6m': 0 };
  for (const line of lines) if (line.size) quotedBySize[line.size] += line.line.tents;
  const sizes: RateSize[] = ['4m', '5m', '6m'];
  const quotedAny = sizes.some((size) => quotedBySize[size] > 0);
  for (const size of sizes) {
    const item = itemForFleet(store, SIZE_FLEET[size]);
    if (!item || demand.has(item.id)) continue;
    const qty = quotedAny ? quotedBySize[size] : size === '5m' ? job.tentsEstimate : 0;
    if (qty > 0) demand.set(item.id, qty);
  }
  return demand;
}

export function jobAllocationSummary(
  store: OpsStore,
  job: OpsJob,
  bookings: BookingRecord[],
  asOf = todayIso(),
): JobAllocationSummary {
  const linkedSlug = jobLinkSlug(job);
  const canRelease = !isDirectInvoicedJob(job);
  const releaseDate = jobReleaseDate(job);
  const released = isJobReleased(job, asOf);

  const allocMap = jobItemDemand(store, job, bookings);
  const tentItemIds = new Set(
    store.inventory
      .filter((item) => item.fleetKey === 'tents4' || item.fleetKey === 'tents5' || item.fleetKey === 'tents6')
      .map((item) => item.id),
  );
  let allocatedTents = 0;
  for (const [itemId, qty] of allocMap) {
    if (tentItemIds.has(itemId)) allocatedTents += qty;
  }
  if (allocatedTents === 0 && job.tentsEstimate > 0) allocatedTents = job.tentsEstimate;

  let bookedTents = 0;
  for (const booking of linkedGuestBookings(job, bookings)) {
    const fleet = bookingFleetDemand(booking);
    bookedTents += fleet.tents4 + fleet.tents5 + fleet.tents6;
  }

  const remainingTents = released ? 0 : Math.max(0, allocatedTents - bookedTents);
  const overBy = allocatedTents > 0 && bookedTents > allocatedTents ? bookedTents - allocatedTents : 0;
  const effectiveTents = released ? bookedTents : Math.max(allocatedTents, bookedTents);

  return {
    linkedSlug,
    canRelease,
    releaseDate,
    released,
    allocatedTents,
    bookedTents,
    remainingTents,
    overBy,
    effectiveTents,
  };
}

function bookingItemMap(store: OpsStore, booking: BookingRecord): Map<string, number> {
  const fleet = bookingFleetDemand(booking);
  const items = new Map<string, number>();
  for (const [key, qty] of Object.entries(fleet) as [FleetKey, number][]) {
    if (!qty) continue;
    const item = itemForFleet(store, key);
    if (item) items.set(item.id, (items.get(item.id) || 0) + qty);
  }
  return items;
}

function bookingStayWindow(booking: BookingRecord): { start: string; end: string } | null {
  if (!booking.checkinDate || !booking.checkoutDate) return null;
  const lastNight = addDays(booking.checkoutDate, -1);
  return {
    start: booking.checkinDate,
    end: lastNight >= booking.checkinDate ? lastNight : booking.checkinDate,
  };
}

function eachDay(start: string, end: string, visit: (iso: string) => void) {
  let cursor = start;
  let guard = 0;
  while (cursor <= end && guard < 800) {
    visit(cursor);
    cursor = addDays(cursor, 1);
    guard += 1;
  }
}

export interface DemandSource {
  kind: 'job' | 'guest';
  id: string;
  label: string;
  stage?: JobStage;
  start: string;
  end: string;
  href: string;
  items: Map<string, number>;
  /** Optional per-item, per-day demand (used for linked jobs where MAX(job, stays) varies by night). */
  dailyItems?: Map<string, Map<string, number>>;
}

export function demandSources(
  store: OpsStore,
  bookings: BookingRecord[],
  stages: JobStage[] = LIVE_STAGES,
  asOf = todayIso(),
): DemandSource[] {
  const sources: DemandSource[] = [];
  const activeGuests = activeGuestBookings(bookings);
  const claimedBookingRefs = new Set<string>();

  for (const job of store.jobs) {
    if (!stages.includes(job.stage)) continue;
    const window = jobWindow(job);
    const linked = linkedGuestBookings(job, activeGuests);
    const released = isJobReleased(job, asOf);
    const jobAlloc = released ? new Map<string, number>() : jobItemDemand(store, job, activeGuests);

    if (linked.length === 0) {
      if (!window || !jobAlloc.size) continue;
      sources.push({
        kind: 'job',
        id: job.id,
        label: job.title,
        stage: job.stage,
        start: window.start,
        end: window.end,
        href: `/studio/ops/jobs/${encodeURIComponent(job.id)}`,
        items: jobAlloc,
      });
      continue;
    }

    // Linked job: combine job allocation + paid linked stays using MAX(jobAlloc, linkedStays) per item per night.
    for (const booking of linked) claimedBookingRefs.add(booking.bookingRef);

    const stayByItemDay = new Map<string, Map<string, number>>();
    let minStart = window?.start || '';
    let maxEnd = window?.end || '';

    for (const booking of linked) {
      const stayWin = bookingStayWindow(booking);
      if (!stayWin) continue;
      if (!minStart || stayWin.start < minStart) minStart = stayWin.start;
      if (!maxEnd || stayWin.end > maxEnd) maxEnd = stayWin.end;
      const bItems = bookingItemMap(store, booking);
      for (const [itemId, qty] of bItems) {
        const days = stayByItemDay.get(itemId) || new Map<string, number>();
        eachDay(stayWin.start, stayWin.end, (iso) => days.set(iso, (days.get(iso) || 0) + qty));
        stayByItemDay.set(itemId, days);
      }
    }

    if (!minStart || !maxEnd) continue;

    const allItemIds = new Set<string>([...jobAlloc.keys(), ...stayByItemDay.keys()]);
    const dailyItems = new Map<string, Map<string, number>>();
    const peakItems = new Map<string, number>();

    for (const itemId of allItemIds) {
      const allocQty = jobAlloc.get(itemId) || 0;
      const stayDays = stayByItemDay.get(itemId);
      const itemDays = new Map<string, number>();
      let itemPeak = 0;

      eachDay(minStart, maxEnd, (iso) => {
        const inJobWindow = Boolean(window && iso >= window.start && iso <= window.end);
        const allocOnDay = inJobWindow ? allocQty : 0;
        const stayOnDay = stayDays?.get(iso) || 0;
        const qty = Math.max(allocOnDay, stayOnDay);
        if (qty > 0) {
          itemDays.set(iso, qty);
          if (qty > itemPeak) itemPeak = qty;
        }
      });

      if (itemPeak > 0) {
        dailyItems.set(itemId, itemDays);
        peakItems.set(itemId, itemPeak);
      }
    }

    if (!peakItems.size) continue;
    sources.push({
      kind: 'job',
      id: job.id,
      label: job.title,
      stage: job.stage,
      start: minStart,
      end: maxEnd,
      href: `/studio/ops/jobs/${encodeURIComponent(job.id)}`,
      items: peakItems,
      dailyItems,
    });
  }

  for (const booking of activeGuests) {
    if (claimedBookingRefs.has(booking.bookingRef)) continue;
    const stayWin = bookingStayWindow(booking);
    if (!stayWin) continue;
    const items = bookingItemMap(store, booking);
    if (!items.size) continue;
    sources.push({
      kind: 'guest',
      id: booking.bookingRef,
      label: `${booking.customerName} · ${booking.tentType}`,
      start: stayWin.start,
      end: stayWin.end,
      href: `/studio/bookings/${encodeURIComponent(booking.bookingRef)}`,
      items,
    });
  }
  return sources;
}

/** Per item, per day demand between two dates (inclusive). */
export function demandByDay(sources: DemandSource[], from: string, to: string): Map<string, Map<string, number>> {
  const byItem = new Map<string, Map<string, number>>();
  for (const source of sources) {
    const start = source.start > from ? source.start : from;
    const end = source.end < to ? source.end : to;
    if (start > end) continue;
    if (source.dailyItems) {
      for (const [itemId, itemDays] of source.dailyItems) {
        const days = byItem.get(itemId) || new Map<string, number>();
        for (const [iso, qty] of itemDays) {
          if (iso < start || iso > end) continue;
          days.set(iso, (days.get(iso) || 0) + qty);
        }
        if (days.size) byItem.set(itemId, days);
      }
      continue;
    }
    for (const [itemId, qty] of source.items) {
      const days = byItem.get(itemId) || new Map<string, number>();
      eachDay(start, end, (iso) => days.set(iso, (days.get(iso) || 0) + qty));
      byItem.set(itemId, days);
    }
  }
  return byItem;
}

/** Peak concurrent committed kit per FleetKey from the same engine as Capacity, so Bookings and Capacity agree. */
export function fleetNeededFromCapacity(
  store: OpsStore,
  bookings: BookingRecord[],
  from = todayIso(),
  horizonDays = 548,
): Map<FleetKey, { peak: number; peakDate: string; sources: number }> {
  const to = addDays(from, horizonDays);
  const sources = demandSources(store, bookings, COMMITTED_STAGES, from);
  const byItem = demandByDay(sources, from, to);
  const result = new Map<FleetKey, { peak: number; peakDate: string; sources: number }>();

  for (const item of store.inventory) {
    if (!item.fleetKey) continue;
    const days = byItem.get(item.id);
    let peak = 0;
    let peakDate = '';
    for (const [iso, qty] of days || []) {
      if (qty > peak || (qty === peak && iso < peakDate)) {
        peak = qty;
        peakDate = iso;
      }
    }
    const sourceCount = sources.filter(
      (s) => s.items.has(item.id) && s.end >= from && s.start <= to,
    ).length;
    result.set(item.fleetKey, { peak, peakDate, sources: sourceCount });
  }
  return result;
}

export function usableQty(item: OpsInventoryItem, store?: OpsStore): number | null {
  if (store) return usableQtyForItem(store, item);
  if (item.qtyOwned == null) return null;
  return Math.max(0, item.qtyOwned - (item.qtyInRepair || 0));
}

export interface InventoryRow {
  item: OpsInventoryItem;
  usable: number | null;
  allocatedOpen: number;
  outToday: number;
  available: number | null;
  kitValue: number;
  serialized: boolean;
  owned: number | null;
  inRepair: number;
  assetOut: number;
}

export function inventoryRows(store: OpsStore, bookings: BookingRecord[]): InventoryRow[] {
  const today = todayIso();
  const liveJobIds = new Set(store.jobs.filter((job) => LIVE_STAGES.includes(job.stage)).map((job) => job.id));
  const todayDemand = demandByDay(demandSources(store, bookings, LIVE_STAGES), today, today);
  return store.inventory.map((item) => {
    const counts = derivedSkuCounts(store, item);
    const allocatedOpen = store.allocations
      .filter((allocation) => allocation.itemId === item.id && !allocation.returned && liveJobIds.has(allocation.jobId))
      .reduce((sum, allocation) => sum + allocation.qty, 0);
    const assetAllocated = store.assets.filter(
      (asset) => asset.skuId === item.id && asset.status === 'out' && liveJobIds.has(asset.currentJobId),
    ).length;
    const outToday = Math.max(todayDemand.get(item.id)?.get(today) || 0, counts.out);
    const usable = counts.ready;
    return {
      item,
      usable,
      allocatedOpen: Math.max(allocatedOpen, assetAllocated),
      outToday,
      available: usable == null ? null : usable - Math.max(0, outToday - counts.out),
      kitValue: round2((counts.owned || 0) * (item.unitCost || 0)),
      serialized: counts.serialized,
      owned: counts.owned,
      inRepair: counts.inRepair,
      assetOut: counts.out,
    };
  });
}

export interface BuyListRow {
  item: OpsInventoryItem;
  usable: number | null;
  peakCommitted: number;
  peakCommittedDate: string;
  peakAll: number;
  peakAllDate: string;
  shortCommitted: number;
  shortAll: number;
  firstShortDate: string;
  orderBy: string;
  drivers: string[];
  cost: number;
}

export function buyList(store: OpsStore, bookings: BookingRecord[], horizonDays = 548): BuyListRow[] {
  const from = todayIso();
  const to = addDays(from, horizonDays);
  const committedSources = demandSources(store, bookings, COMMITTED_STAGES);
  const allSources = demandSources(store, bookings, LIVE_STAGES);
  // Guest stays are always committed; demandSources adds them to both lists.
  const committed = demandByDay(committedSources, from, to);
  const all = demandByDay(allSources, from, to);

  const peak = (days: Map<string, number> | undefined) => {
    let max = 0;
    let date = '';
    for (const [iso, qty] of days || []) {
      if (qty > max || (qty === max && iso < date)) {
        max = qty;
        date = iso;
      }
    }
    return { max, date };
  };

  const rows: BuyListRow[] = [];
  for (const item of store.inventory) {
    const committedPeak = peak(committed.get(item.id));
    const allPeak = peak(all.get(item.id));
    if (!allPeak.max) continue;
    const usable = usableQty(item, store);
    const capacity = usable ?? 0;
    let firstShortDate = '';
    const committedDays = [...(committed.get(item.id) || [])].sort(([a], [b]) => a.localeCompare(b));
    for (const [iso, qty] of committedDays) {
      if (qty > capacity) {
        firstShortDate = iso;
        break;
      }
    }
    const drivers = allSources
      .filter((source) => source.items.has(item.id) && source.end >= from && source.start <= to)
      .map((source) => `${source.label} (${source.items.get(item.id)})`)
      .slice(0, 6);
    const shortCommitted = Math.max(0, committedPeak.max - capacity);
    rows.push({
      item,
      usable,
      peakCommitted: committedPeak.max,
      peakCommittedDate: committedPeak.date,
      peakAll: allPeak.max,
      peakAllDate: allPeak.date,
      shortCommitted,
      shortAll: Math.max(0, allPeak.max - capacity),
      firstShortDate,
      orderBy: firstShortDate ? addDays(firstShortDate, -ORDER_LEAD_DAYS) : '',
      drivers,
      cost: round2(shortCommitted * (item.unitCost || 0)),
    });
  }
  return rows.sort((a, b) => {
    if ((a.usable == null) !== (b.usable == null)) return a.usable == null ? -1 : 1;
    return b.shortCommitted - a.shortCommitted || b.shortAll - a.shortAll;
  });
}

export interface CapacityMonth {
  year: number;
  month: number;
  label: string;
  prev: string;
  next: string;
  days: string[];
  rows: {
    item: OpsInventoryItem;
    usable: number | null;
    committed: number[];
    pencilled: number[];
  }[];
  sources: DemandSource[];
}

export function capacityMonth(store: OpsStore, bookings: BookingRecord[], year: number, month: number): CapacityMonth {
  const first = toIso(new Date(year, month - 1, 1));
  const last = toIso(new Date(year, month, 0));
  const days: string[] = [];
  eachDay(first, last, (iso) => days.push(iso));

  const committedSources = demandSources(store, bookings, COMMITTED_STAGES);
  const allSources = demandSources(store, bookings, LIVE_STAGES);
  const committed = demandByDay(committedSources, first, last);
  const all = demandByDay(allSources, first, last);

  const tentKeys = new Set<FleetKey>(['tents4', 'tents5', 'tents6']);
  const rows = store.inventory
    .filter((item) => (item.fleetKey && tentKeys.has(item.fleetKey)) || all.has(item.id))
    .map((item) => {
      const committedDays = committed.get(item.id);
      const allDays = all.get(item.id);
      return {
        item,
        usable: usableQty(item, store),
        committed: days.map((iso) => committedDays?.get(iso) || 0),
        pencilled: days.map((iso) => Math.max(0, (allDays?.get(iso) || 0) - (committedDays?.get(iso) || 0))),
      };
    });

  const prev = new Date(year, month - 2, 1);
  const next = new Date(year, month, 1);
  const monthParam = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  return {
    year,
    month,
    label: new Date(year, month - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }),
    prev: monthParam(prev),
    next: monthParam(next),
    days,
    rows,
    sources: allSources.filter((source) => source.end >= first && source.start <= last).sort((a, b) => a.start.localeCompare(b.start)),
  };
}

export interface CapacityYearSeries {
  id: string;
  label: string;
  shortLabel: string;
  usable: number | null;
  peak: number;
  peakIso: string;
  busiestMonth: number; // 1-12 or 0 if clear
  busiestMonthPeak: number;
  shortageDays: number;
  activeDays: number;
  /** Non-zero dates only (YYYY-MM-DD -> committed + pencilled) */
  days: Record<string, { c: number; p: number }>;
}

export interface CapacityYearDayDetail {
  items: Array<{ id: string; name: string; c: number; p: number; usable: number | null }>;
  sources: Array<{
    label: string;
    kind: 'job' | 'guest';
    stage?: string;
    href: string;
    start: string;
    end: string;
  }>;
}

export interface CapacityYearMonthMeta {
  month: number; // 1-12
  short: string;
  label: string;
  param: string; // YYYY-MM
  daysInMonth: number;
}

export interface CapacityYear {
  year: number;
  prevYear: number;
  nextYear: number;
  availableYears: number[];
  months: CapacityYearMonthMeta[];
  series: CapacityYearSeries[];
  dayDetails: Record<string, CapacityYearDayDetail>;
}

export function capacityYear(
  store: OpsStore,
  bookings: BookingRecord[],
  year: number,
  today = todayIso(),
): CapacityYear {
  const first = `${year}-01-01`;
  const last = `${year}-12-31`;

  const committedSources = demandSources(store, bookings, COMMITTED_STAGES, today);
  const allSources = demandSources(store, bookings, LIVE_STAGES, today);
  const committed = demandByDay(committedSources, first, last);
  const all = demandByDay(allSources, first, last);

  // Collect available years across all live demand sources
  const yearSet = new Set<number>([year, Number(today.slice(0, 4))]);
  for (const src of allSources) {
    const sy = Number(src.start.slice(0, 4));
    const ey = Number(src.end.slice(0, 4));
    if (sy >= 2024 && sy <= 2035) yearSet.add(sy);
    if (ey >= 2024 && ey <= 2035) yearSet.add(ey);
  }
  const availableYears = [...yearSet].sort((a, b) => a - b);

  const tentKeys = new Set<FleetKey>(['tents4', 'tents5', 'tents6']);
  const trackedItems = store.inventory.filter(
    (item) => (item.fleetKey && tentKeys.has(item.fleetKey)) || all.has(item.id),
  );
  const tentItems = trackedItems.filter((item) => item.fleetKey && tentKeys.has(item.fleetKey));

  const summarizeSeries = (
    id: string,
    label: string,
    shortLabel: string,
    usable: number | null,
    daysMap: Record<string, { c: number; p: number }>,
  ): CapacityYearSeries => {
    let peak = 0;
    let peakIso = '';
    let shortageDays = 0;
    let activeDays = 0;
    const monthPeaks = new Array<number>(13).fill(0);

    for (const [iso, { c, p }] of Object.entries(daysMap)) {
      const total = c + p;
      if (total <= 0) continue;
      activeDays += 1;
      const m = Number(iso.slice(5, 7));
      if (total > monthPeaks[m]) monthPeaks[m] = total;
      if (total > peak || (total === peak && (!peakIso || iso < peakIso))) {
        peak = total;
        peakIso = iso;
      }
      if (usable != null && total > usable) shortageDays += 1;
    }

    let busiestMonth = 0;
    let busiestMonthPeak = 0;
    for (let m = 1; m <= 12; m++) {
      if (monthPeaks[m] > busiestMonthPeak) {
        busiestMonthPeak = monthPeaks[m];
        busiestMonth = m;
      }
    }

    return {
      id,
      label,
      shortLabel,
      usable,
      peak,
      peakIso,
      busiestMonth,
      busiestMonthPeak,
      shortageDays,
      activeDays,
      days: daysMap,
    };
  };

  const allTentsDays: Record<string, { c: number; p: number }> = {};
  const allGearDays: Record<string, { c: number; p: number }> = {};
  const itemSeries: CapacityYearSeries[] = [];
  const activeDates = new Set<string>();

  for (const item of trackedItems) {
    const cMap = committed.get(item.id);
    const aMap = all.get(item.id);
    const itemDays: Record<string, { c: number; p: number }> = {};
    const isTent = Boolean(item.fleetKey && tentKeys.has(item.fleetKey));

    if (aMap) {
      for (const [iso, total] of aMap.entries()) {
        if (total <= 0) continue;
        const c = cMap?.get(iso) || 0;
        const p = Math.max(0, total - c);
        itemDays[iso] = { c, p };
        activeDates.add(iso);

        const prevGear = allGearDays[iso] || { c: 0, p: 0 };
        allGearDays[iso] = { c: prevGear.c + c, p: prevGear.p + p };

        if (isTent) {
          const prevTent = allTentsDays[iso] || { c: 0, p: 0 };
          allTentsDays[iso] = { c: prevTent.c + c, p: prevTent.p + p };
        }
      }
    }

    const shortLabel = item.name
      .replace(/^Bell tent /i, '')
      .replace(/^Raised air-frame mattress$/i, 'Beds')
      .replace(/^Hotel linen and duvet set$/i, 'Linen')
      .replace(/^Pillow$/i, 'Pillows');

    itemSeries.push(summarizeSeries(item.id, item.name, shortLabel, usableQty(item, store), itemDays));
  }

  // Sum usable stock only when every item in the group has been counted (avoid misleading partial totals)
  const tentUsables = tentItems.map((i) => usableQty(i, store)).filter((q): q is number => q != null);
  const allTentsUsable =
    tentItems.length > 0 && tentUsables.length === tentItems.length
      ? tentUsables.reduce((s, n) => s + n, 0)
      : null;
  const gearUsables = trackedItems.map((i) => usableQty(i, store)).filter((q): q is number => q != null);
  const allGearUsable =
    trackedItems.length > 0 && gearUsables.length === trackedItems.length
      ? gearUsables.reduce((s, n) => s + n, 0)
      : null;

  const series: CapacityYearSeries[] = [
    summarizeSeries('all_tents', 'All Bell Tents', 'All Tents', allTentsUsable, allTentsDays),
    summarizeSeries('all_gear', 'All Tracked Gear', 'All Gear', allGearUsable, allGearDays),
    ...itemSeries,
  ];

  // Per-day detailed breakdown for clickable tile Floating Inspector
  const dayDetails: Record<string, CapacityYearDayDetail> = {};
  const yearSources = allSources.filter((s) => s.end >= first && s.start <= last);

  for (const iso of activeDates) {
    const items: CapacityYearDayDetail['items'] = [];
    for (const item of trackedItems) {
      const total = all.get(item.id)?.get(iso) || 0;
      if (total <= 0) continue;
      const c = committed.get(item.id)?.get(iso) || 0;
      items.push({
        id: item.id,
        name: item.name,
        c,
        p: Math.max(0, total - c),
        usable: usableQty(item, store),
      });
    }
    const sources = yearSources
      .filter((src) => src.start <= iso && src.end >= iso)
      .map((src) => ({
        label: src.label,
        kind: src.kind,
        stage: src.stage,
        href: src.href,
        start: src.start,
        end: src.end,
      }));
    dayDetails[iso] = { items, sources };
  }

  const monthLabels = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  const monthShorts = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const months: CapacityYearMonthMeta[] = monthLabels.map((label, idx) => ({
    month: idx + 1,
    short: monthShorts[idx],
    label,
    param: `${year}-${String(idx + 1).padStart(2, '0')}`,
    daysInMonth: new Date(year, idx + 1, 0).getDate(),
  }));

  return {
    year,
    prevYear: year - 1,
    nextYear: year + 1,
    availableYears,
    months,
    series,
    dayDetails,
  };
}

// ---------- site visits ----------

/** Share of checks in their good state. A `good: false` flag counts as good when it is not ticked. */
export function siteVisitProgress(visit: OpsSiteVisit): { good: number; total: number; pct: number } {
  const total = SITE_VISIT_CHECKS.length;
  const good = SITE_VISIT_CHECKS.filter((check) => Boolean(visit[check.key]) === check.good).length;
  return { good, total, pct: total ? Math.round((good / total) * 100) : 0 };
}

export function tentsThatFit(widthM: number, lengthM: number): number {
  if (!widthM || !lengthM) return 0;
  return Math.floor(widthM / FIVE_M_PITCH_METRES) * Math.floor(lengthM / FIVE_M_PITCH_METRES);
}
