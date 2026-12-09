/**
 * Cosy Studio Ops — B2B / event / wedding job pipeline (replaces the Airtable base).
 * Separate from Stripe guest bookings (`BookingRecord`), which stay the source of truth for paid stays.
 */
import type { FleetKey } from './booking-ops-calendar';

export type JobStage = 'enquiry' | 'quote' | 'agreement_sent' | 'confirmed' | 'closed' | 'lost';

export const JOB_STAGES: { id: JobStage; label: string; short: string }[] = [
  { id: 'enquiry', label: 'Enquiry', short: 'Enquiry' },
  { id: 'quote', label: 'Quote sent', short: 'Quote' },
  { id: 'agreement_sent', label: 'Agreement sent', short: 'Agreement' },
  { id: 'confirmed', label: 'Confirmed', short: 'Confirmed' },
  { id: 'closed', label: 'Closed', short: 'Closed' },
  { id: 'lost', label: 'Lost', short: 'Lost' },
];

/** Stages still in play (counted in pipeline KPIs and capacity). */
export const LIVE_STAGES: JobStage[] = ['enquiry', 'quote', 'agreement_sent', 'confirmed'];
/** Stages that hold kit on the calendar for capacity and the buy list. */
export const COMMITTED_STAGES: JobStage[] = ['agreement_sent', 'confirmed'];

export type JobType =
  | 'wedding'
  | 'event'
  | 'festival'
  | 'corporate'
  | 'private_party'
  | 'kids_party'
  | 'camping';

export const JOB_TYPES: { id: JobType; label: string }[] = [
  { id: 'wedding', label: 'Wedding' },
  { id: 'event', label: 'Event' },
  { id: 'festival', label: 'Festival' },
  { id: 'corporate', label: 'Corporate' },
  { id: 'private_party', label: 'Private party' },
  { id: 'kids_party', label: 'Kids party' },
  { id: 'camping', label: 'Camping' },
];

/** Organiser-paid work: deposit invoice on agreement, balance before arrival. Weddings are guest-paid. */
export const INVOICED_TYPES: JobType[] = ['event', 'festival', 'corporate', 'private_party', 'kids_party', 'camping'];

export type OpsOwner = 'jeremie' | 'trystan';

export const OPS_OWNERS: { id: OpsOwner; label: string }[] = [
  { id: 'jeremie', label: 'Jeremie' },
  { id: 'trystan', label: 'Trystan' },
];

export interface OpsActivity {
  at: string;
  text: string;
}

export type WeddingSiteStatus = 'draft' | 'linked' | 'published';

/** Backend link for a wedding's guest booking site. The on-domain builder is a follow-up project. */
export interface WeddingSite {
  externalUrl: string;
  /** Reserved for the future `/weddings/[slug]` page on cosycanvasco.com. */
  slug: string;
  status: WeddingSiteStatus;
  bookingsClose: string;
  caps4: number;
  caps5: number;
  caps6: number;
  notes: string;
}

export interface OpsJob {
  id: string;
  title: string;
  clientId: string;
  type: JobType;
  stage: JobStage;
  enquiryDate: string;
  setupDate: string;
  arrivalDate: string;
  departureDate: string;
  takedownDate: string;
  venue: string;
  postcode: string;
  what3words: string;
  milesFromBase: number;
  guests: number;
  /** Rough tent count before quote lines exist (pipeline sizing). */
  tentsEstimate: number;
  deliveryFee: number;
  logisticsFee: number;
  extras: number;
  discountPct: number;
  depositPct: number;
  estimatedCosts: number;
  commissionPct: number;
  balanceDueOverride: string;
  agreementSigned: boolean;
  agreementSignedAt: string;
  /** Free-text next step set by staff or Claude; the computed `nextStep()` still drives the Studio prompt. */
  nextStepNote: string;
  /** Where the enquiry came from, e.g. "email", "instagram". */
  source: string;
  sourceEmailUrl: string;
  poNumber: string;
  insuranceRequired: string;
  decisionMaker: string;
  contactOnDay: string;
  venueContact: string;
  venueRules: string;
  otherSuppliers: string;
  jobFolderUrl: string;
  notes: string;
  /** Links a job to live guest bookings, e.g. `rat-race-c2c-2027`. */
  eventSlug: string;
  /** Optional deadline after which unbooked allocation releases (guest-paid jobs only; invoiced jobs ignore it). */
  releaseDate: string;
  weddingSite: WeddingSite | null;
  crmHandoffAt: string;
  activity: OpsActivity[];
  createdAt: string;
  updatedAt: string;
}

export interface OpsClient {
  id: string;
  name: string;
  organisation: string;
  email: string;
  phone: string;
  billingAddress: string;
  source: string;
  notes: string;
  marketingConsent: boolean;
  consentDate: string;
  consentSource: string;
  createdAt: string;
  updatedAt: string;
}

export type RateSize = '4m' | '5m' | '6m';
export type RatePricingMode = 'per_night' | 'package';

export interface OpsRate {
  id: string;
  name: string;
  size: RateSize;
  level: string;
  pricingMode: RatePricingMode;
  firstNight: number;
  extraNight: number;
  packagePrice: number;
  packageNights: number;
  guestsPerTent: number;
  whatsIncluded: string;
  active: boolean;
}

export interface OpsQuoteLine {
  id: string;
  jobId: string;
  rateId: string;
  tents: number;
  priceOverride: number | null;
  note: string;
}

export type PaymentType = 'deposit' | 'balance' | 'extra' | 'damage_deposit' | 'refund';
export type PaymentMethod =
  | ''
  | 'stripe_invoice'
  | 'stripe_link'
  | 'bank_transfer'
  | 'revolut'
  | 'card'
  | 'cash'
  | 'other';

export const PAYMENT_TYPES: { id: PaymentType; label: string }[] = [
  { id: 'deposit', label: 'Deposit' },
  { id: 'balance', label: 'Balance' },
  { id: 'extra', label: 'Extras' },
  { id: 'damage_deposit', label: 'Damage deposit' },
  { id: 'refund', label: 'Refund' },
];

export const PAYMENT_METHODS: { id: PaymentMethod; label: string }[] = [
  { id: '', label: 'Not paid yet' },
  { id: 'stripe_invoice', label: 'Stripe invoice' },
  { id: 'stripe_link', label: 'Stripe payment link' },
  { id: 'bank_transfer', label: 'Bank transfer' },
  { id: 'revolut', label: 'Revolut' },
  { id: 'card', label: 'Card (in person)' },
  { id: 'cash', label: 'Cash' },
  { id: 'other', label: 'Other' },
];

export interface OpsPayment {
  id: string;
  invoiceNo: string;
  jobId: string;
  type: PaymentType;
  payer: string;
  payerEmail: string;
  amount: number;
  invoiceDate: string;
  dueDate: string;
  paidDate: string;
  method: PaymentMethod;
  notes: string;
  invoiceFileUrl: string;
  stripeCustomerId: string;
  stripeInvoiceId: string;
  hostedInvoiceUrl: string;
  stripePaymentLinkId: string;
  checkoutUrl: string;
  sentAt: string;
  lastReminderAt: string;
  createdAt: string;
  updatedAt: string;
}

export type SiteVisitStatus = 'to_book' | 'booked' | 'done' | 'plan_sent';

export const SITE_VISIT_STATUSES: { id: SiteVisitStatus; label: string }[] = [
  { id: 'to_book', label: 'To book' },
  { id: 'booked', label: 'Booked' },
  { id: 'done', label: 'Visited' },
  { id: 'plan_sent', label: 'Plan sent' },
];

/** Yes/no checks from the site-visit form. `good: false` = a flag where ticking means extra work. */
export const SITE_VISIT_CHECKS = [
  { key: 'broughtKit', label: 'Brought kit', group: 'Prep', good: true },
  { key: 'fitsAllTents', label: 'Fits all tents', group: 'Ground', good: true },
  { key: 'levelGround', label: 'Level ground', group: 'Ground', good: true },
  { key: 'firmGround', label: 'Firm ground (peg test)', group: 'Ground', good: true },
  { key: 'drainageOk', label: 'Drainage OK', group: 'Ground', good: true },
  { key: 'cablesMarked', label: 'Cables and drains marked', group: 'Ground', good: true },
  { key: 'grassCutAgreed', label: 'Grass cut agreed', group: 'Ground', good: true },
  { key: 'livestockMoved', label: 'Livestock moved', group: 'Ground', good: true },
  { key: 'vanRouteOk', label: 'Van route OK', group: 'Access', good: true },
  { key: 'unloadingAgreed', label: 'Unloading and parking agreed', group: 'Access', good: true },
  { key: 'groundProtectionNeeded', label: 'Ground protection needed', group: 'Access', good: false },
  { key: 'waterTap', label: 'Water tap', group: 'Services', good: true },
  { key: 'nightLighting', label: 'Night lighting to toilets', group: 'Services', good: true },
  { key: 'clearOfTrees', label: 'Clear of trees', group: 'Comfort', good: true },
  { key: 'awayFromNoise', label: 'Away from late noise', group: 'Comfort', good: true },
  { key: 'setupWindowConfirmed', label: 'Set-up window confirmed', group: 'Agreements', good: true },
  { key: 'fireRulesConfirmed', label: 'Fire rules confirmed', group: 'Agreements', good: true },
  { key: 'overnightSecurity', label: 'Overnight security', group: 'Agreements', good: true },
  { key: 'photosTaken', label: 'Photos taken', group: 'Record', good: true },
  { key: 'followUpEmailSent', label: 'Follow-up email sent', group: 'Record', good: true },
] as const;

export type SiteVisitCheckKey = (typeof SITE_VISIT_CHECKS)[number]['key'];

export const GROUND_TYPES = ['', 'Grass', 'Lawn', 'Field / pasture', 'Gravel', 'Hardstanding', 'Sand', 'Mixed'];
export const POWER_OPTIONS = ['', 'None', 'Mains nearby', 'Generator needed', 'Venue supply'];
export const TOILET_OPTIONS = ['', 'Venue toilets', 'Venue toilets and showers', 'Hire needed', 'None'];
export const SIGNAL_OPTIONS = ['', 'Good', 'Patchy', 'None'];

export type OpsSiteVisit = {
  id: string;
  title: string;
  jobId: string;
  visitDate: string;
  status: SiteVisitStatus;
  areaWidth: number;
  areaLength: number;
  groundType: string;
  carryDistance: number;
  power: string;
  powerDistance: number;
  toilets: string;
  phoneSignal: string;
  prevailingWind: string;
  hazards: string;
  cornerW3w: string;
  agreedOnSite: string;
  risks: string;
  photosUrl: string;
  sketchUrl: string;
  createdAt: string;
  updatedAt: string;
} & Record<SiteVisitCheckKey, boolean>;

export const INVENTORY_CATEGORIES = [
  'Tents',
  'Beds and bedding',
  'Furnishings',
  'Lighting and power',
  'Kitchen and fire',
  'Pitching kit',
  'Add-ons',
];

export const CONDITIONS = ['', 'Good', 'Needs check', 'Needs repair', 'Retired'];

export interface OpsInventoryItem {
  id: string;
  name: string;
  /** Site kit-catalog SKU when one exists (site cost and tests win). */
  sku: string;
  /** Guest-booking fleet key this item covers, so guest stays count against it. */
  fleetKey: FleetKey | '';
  category: string;
  /** null = not counted yet. Never imported from Airtable when it conflicts with the site. */
  qtyOwned: number | null;
  qtyInRepair: number;
  unitCost: number;
  location: string;
  condition: string;
  lastChecked: string;
  notes: string;
  photoUrl: string;
}

export interface OpsKitAllocation {
  id: string;
  jobId: string;
  itemId: string;
  qty: number;
  packed: boolean;
  returned: boolean;
  qtyDamaged: number;
  notes: string;
  /** Pencilled in (e.g. by Claude) and awaiting staff confirmation. Still counts against capacity. */
  provisional: boolean;
  createdBy: string;
}

/** Physical unit statuses. Only `ready` can be allocated / scanned out. */
export type AssetStatus = 'ready' | 'out' | 'drying' | 'cleaning' | 'repair' | 'retired';

export const ASSET_STATUSES: { id: AssetStatus; label: string }[] = [
  { id: 'ready', label: 'Ready' },
  { id: 'out', label: 'Out' },
  { id: 'drying', label: 'Drying' },
  { id: 'cleaning', label: 'Cleaning' },
  { id: 'repair', label: 'Repair' },
  { id: 'retired', label: 'Retired' },
];

export const ASSET_LOCATIONS = [
  'Container, Falkirk',
  'Cobleland cubby',
  'Unit',
  'Van',
  'On job',
  'Workshop',
] as const;

export type ScanAction = 'out' | 'in' | 'swap' | 'status';
export type ReturnCheck = '' | 'dry_clean' | 'wet' | 'dirty' | 'damaged' | 'beyond_repair';

export const RETURN_CHECKS: { id: Exclude<ReturnCheck, ''>; label: string; status: AssetStatus }[] = [
  { id: 'dry_clean', label: 'Dry and clean', status: 'ready' },
  { id: 'wet', label: 'Wet', status: 'drying' },
  { id: 'dirty', label: 'Dirty', status: 'cleaning' },
  { id: 'damaged', label: 'Damaged', status: 'repair' },
  { id: 'beyond_repair', label: 'Beyond repair', status: 'retired' },
];

export type MaintenanceAction = 'dried' | 'cleaned' | 'reproofed' | 'repaired' | 'inspected' | 'other';

export const MAINTENANCE_ACTIONS: { id: MaintenanceAction; label: string }[] = [
  { id: 'dried', label: 'Dried' },
  { id: 'cleaned', label: 'Cleaned' },
  { id: 'reproofed', label: 'Reproofed' },
  { id: 'repaired', label: 'Repaired' },
  { id: 'inspected', label: 'Inspected' },
  { id: 'other', label: 'Other' },
];

/** One physical unit (canvas, pole set, bed, bag…). ID e.g. CC-T5-001. */
export interface OpsAsset {
  id: string;
  /** Links to OpsInventoryItem.id (the SKU). */
  skuId: string;
  label: string;
  model: string;
  supplier: string;
  purchaseDate: string;
  cost: number;
  weightKg: number;
  packedLcm: number;
  packedWcm: number;
  packedHcm: number;
  location: string;
  status: AssetStatus;
  conditionNotes: string;
  /** Newline-separated photo URLs. */
  photoUrls: string;
  kitId: string;
  currentJobId: string;
  hireCount: number;
  lastReproofAt: string;
  /** ISO timestamp when status became drying / cleaning / repair. */
  statusSince: string;
  retiredReason: string;
  /** Counts of small parts kept in this bag (not individually QR’d). */
  bagPegs: number;
  bagGuyLines: number;
  bagSmallParts: string;
  createdAt: string;
  updatedAt: string;
}

/** Named kit grouping assets (e.g. "5m furnished kit 07"). */
export interface OpsKit {
  id: string;
  name: string;
  location: string;
  status: AssetStatus;
  currentJobId: string;
  statusSince: string;
  /** Override weight/size; 0 = sum members. */
  weightKgOverride: number;
  packedLcmOverride: number;
  packedWcmOverride: number;
  packedHcmOverride: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface OpsScanEvent {
  id: string;
  at: string;
  actor: string;
  action: ScanAction;
  assetId: string;
  kitId: string;
  jobId: string;
  /** For swap: the asset that came off the job. */
  swappedAssetId: string;
  returnCheck: ReturnCheck;
  note: string;
  photoUrls: string;
  vehicleId: string;
}

export interface OpsMaintenanceLog {
  id: string;
  assetId: string;
  at: string;
  action: MaintenanceAction;
  who: string;
  photoUrls: string;
  cost: number;
  notes: string;
  jobId: string;
}

export type TaskType = 'client_comms' | 'internal';
export type TaskStatus = 'todo' | 'doing' | 'done';

export const TASK_STATUSES: { id: TaskStatus; label: string }[] = [
  { id: 'todo', label: 'To do' },
  { id: 'doing', label: 'Doing' },
  { id: 'done', label: 'Done' },
];

export interface OpsChecklistTemplate {
  id: string;
  title: string;
  usedFor: JobType[];
  type: TaskType;
  owner: OpsOwner;
  /** Due this many weeks before arrival; negative = after. null = use `daysAfterSpawn`. */
  weeksBeforeArrival: number | null;
  daysAfterSpawn: number;
  order: number;
  emailTemplateId: string;
  howTo: string;
}

export interface OpsTask {
  id: string;
  jobId: string;
  templateId: string;
  title: string;
  owner: OpsOwner;
  type: TaskType;
  status: TaskStatus;
  weeksBeforeArrival: number | null;
  /** Spawn-relative due date for templates without a weeks offset. */
  baseDueDate: string;
  dueDateOverride: string;
  emailTemplateId: string;
  notes: string;
  completedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface OpsEmailTemplate {
  id: string;
  name: string;
  whenToSend: string;
  usedFor: JobType[];
  subject: string;
  body: string;
  order: number;
}

export interface OpsStore {
  version: 1;
  seededAt: string;
  nextInvoiceNumber: number;
  jobs: OpsJob[];
  clients: OpsClient[];
  rates: OpsRate[];
  quoteLines: OpsQuoteLine[];
  payments: OpsPayment[];
  siteVisits: OpsSiteVisit[];
  inventory: OpsInventoryItem[];
  allocations: OpsKitAllocation[];
  assets: OpsAsset[];
  kits: OpsKit[];
  scanEvents: OpsScanEvent[];
  maintenanceLogs: OpsMaintenanceLog[];
  checklistTemplates: OpsChecklistTemplate[];
  tasks: OpsTask[];
  emailTemplates: OpsEmailTemplate[];
}

export type OpsCollection = Exclude<keyof OpsStore, 'version' | 'seededAt' | 'nextInvoiceNumber'>;

export function labelFor<T extends string>(list: { id: T; label: string }[], id: T | string): string {
  return list.find((entry) => entry.id === id)?.label ?? String(id || '—');
}
