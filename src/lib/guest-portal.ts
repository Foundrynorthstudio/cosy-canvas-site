import type { BookingRecord, BookingSetupStage } from './booking';
import { readAuthEnv } from './journal-auth';
import type { PricingSettings } from './pricing-settings';

export interface SetupStep {
  id: BookingSetupStage;
  label: string;
  shortLabel: string;
  detail: string;
  state: 'done' | 'active' | 'upcoming';
}

export interface CampsiteGuide {
  name: string;
  region: string;
  mapsQuery: string;
  defaultW3w?: string;
  arrivalTip: string;
  nearestSupplies: string;
  localPicks: string[];
  weatherHint: string;
}

export interface TripUpgradeOption {
  id: 'woodburner' | 'starlink' | 'comfort_pack' | 'movie_night';
  title: string;
  tagline: string;
  badge: string;
  price: number;
  unitLabel: string;
  icon: string;
  alreadyIncluded: boolean;
}

const PORTAL_TOKEN_PREFIX = 'guest-portal-v1:';

function tokenPayload(bookingRef: string, email: string): string {
  return `${PORTAL_TOKEN_PREFIX}${bookingRef.trim().toUpperCase()}:${email.trim().toLowerCase()}`;
}

function portalSecret(): string {
  return (
    readAuthEnv('JOURNAL_SESSION_SECRET') ||
    readAuthEnv('JOURNAL_ADMIN_PASSWORD') ||
    'cosy-canvas-local-guest-portal-key'
  );
}

async function signPayload(payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(portalSecret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(payload)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

export async function guestPortalToken(bookingRef: string, email: string): Promise<string> {
  return signPayload(tokenPayload(bookingRef, email));
}

export async function verifyGuestPortalToken(
  bookingRef: string,
  email: string,
  supplied: string | null | undefined,
): Promise<boolean> {
  if (!supplied) return false;
  const expected = await guestPortalToken(bookingRef, email);
  const candidate = supplied.trim();
  if (candidate.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= expected.charCodeAt(i) ^ candidate.charCodeAt(i);
  }
  return diff === 0;
}

export async function guestPortalPath(booking: Pick<BookingRecord, 'bookingRef' | 'customerEmail'>): Promise<string> {
  const token = await guestPortalToken(booking.bookingRef, booking.customerEmail);
  return `/trip/${encodeURIComponent(booking.bookingRef)}?token=${encodeURIComponent(token)}`;
}

export function isSelfCollectBooking(booking: Pick<BookingRecord, 'fulfillment'>): boolean {
  return /self[\s-]?collect|diy|falkirk\s*pickup|collect/i.test(booking.fulfillment || '');
}

export function checkinCompletionCount(booking: BookingRecord): { done: number; total: number } {
  const c = booking.checkin;
  const total = 4;
  let done = 0;
  if (c?.guestsConfirmed) done += 1;
  if (c?.dietaryConfirmed || Boolean(booking.dietaryNotes?.trim())) done += 1;
  if (Boolean(c?.eta?.trim()) || Boolean(c?.vehicleReg?.trim())) done += 1;
  if (Boolean(c?.termsSignedAt) || Boolean(booking.agreementSigned)) done += 1;
  return { done, total };
}

export function resolveSetupTracker(booking: BookingRecord): {
  currentStage: BookingSetupStage;
  isDiy: boolean;
  steps: SetupStep[];
} {
  const isDiy = isSelfCollectBooking(booking);
  const checkin = checkinCompletionCount(booking);
  const inferredStage: BookingSetupStage =
    booking.setupStage ||
    (checkin.done === checkin.total ? 'checkin_done' : 'confirmed');

  if (isDiy) {
    const order: BookingSetupStage[] = ['confirmed', 'checkin_done', 'packed', 'depot_ready'];
    const currentIdx = Math.max(0, order.indexOf(inferredStage === 'pitched' || inferredStage === 'en_route' ? 'depot_ready' : inferredStage));
    const defs: Array<{ id: BookingSetupStage; label: string; shortLabel: string; detail: string }> = [
      { id: 'confirmed', label: 'Booking Confirmed', shortLabel: 'Confirmed', detail: 'Dates reserved & deposit logged' },
      { id: 'checkin_done', label: 'Online Check-In', shortLabel: 'Check-In', detail: `${checkin.done}/${checkin.total} steps completed` },
      { id: 'packed', label: 'Kit Packed at Falkirk', shortLabel: 'Packed', detail: 'Bell tent, bedding & extras quality-checked' },
      { id: 'depot_ready', label: 'Ready to Collect', shortLabel: 'Depot Ready', detail: 'Ready at Falkirk Depot (09:00–17:00 Mon–Sat)' },
    ];
    return {
      currentStage: order[currentIdx],
      isDiy: true,
      steps: defs.map((def, idx) => ({
        ...def,
        state: idx < currentIdx ? 'done' : idx === currentIdx ? 'active' : 'upcoming',
      })),
    };
  }

  const order: BookingSetupStage[] = ['confirmed', 'checkin_done', 'packed', 'en_route', 'pitched'];
  const normalized = inferredStage === 'depot_ready' ? 'packed' : inferredStage;
  const currentIdx = Math.max(0, order.indexOf(normalized));
  const defs: Array<{ id: BookingSetupStage; label: string; shortLabel: string; detail: string }> = [
    { id: 'confirmed', label: 'Booking Confirmed', shortLabel: 'Confirmed', detail: 'Dates locked & campsite noted' },
    { id: 'checkin_done', label: 'Online Check-In', shortLabel: 'Check-In', detail: `${checkin.done}/${checkin.total} guest steps complete` },
    { id: 'packed', label: 'Kit Packed at Falkirk', shortLabel: 'Packed', detail: 'Canvas, bedding & treats loaded' },
    { id: 'en_route', label: 'Cosy Crew En Route', shortLabel: 'En Route', detail: 'Van on the road to pitch your tent' },
    { id: 'pitched', label: 'Pitched & Ready', shortLabel: 'Pitched', detail: booking.crewNote || 'Tent pitched, beds dressed & fairy lights ready' },
  ];

  return {
    currentStage: order[currentIdx],
    isDiy: false,
    steps: defs.map((def, idx) => ({
      ...def,
      state: idx < currentIdx ? 'done' : idx === currentIdx ? 'active' : 'upcoming',
    })),
  };
}

const SITE_GUIDES: Array<{ match: RegExp; guide: CampsiteGuide }> = [
  {
    match: /cobleland/i,
    guide: {
      name: 'Cobleland Campsite',
      region: 'Loch Lomond & The Trossachs · Gartmore',
      mapsQuery: 'Cobleland Campsite, Gartmore, Stirling FK8 3RR',
      defaultW3w: '///outlines.crisp.river',
      arrivalTip: 'Check in at the Forestry & Land Scotland reception cabin on arrival, then follow the woodland loop to your riverside pitch.',
      nearestSupplies: 'Aberfoyle Co-op & butcher (5 mins drive) · Morrisons Stirling for grocery concierge.',
      localPicks: ['Loch Ard paddle & kayak launch (10 mins)', 'The Forth Inn, Aberfoyle for hearty supper', 'Queen Elizabeth Forest Park cycling trails straight from site'],
      weatherHint: 'Sheltered woodland pitches — pack layers for cool river mist after sunset.',
    },
  },
  {
    match: /fidden|mull/i,
    guide: {
      name: 'Fidden Farm Campsite',
      region: 'Isle of Mull · Fionnphort',
      mapsQuery: 'Fidden Farm, Fionnphort, Isle of Mull PA66 6BN',
      arrivalTip: 'Allow 75 mins scenic single-track drive from Craignure ferry terminal. Passing places are frequent — take it steady.',
      nearestSupplies: 'Fionnphort village store & Keel Row pub (5 mins) · Craignure Spar by the ferry.',
      localPicks: ['White shell-sand beaches straight from the tent flap', 'Iona foot ferry & Abbey (5 mins away)', 'Staffa & Fingal’s Cave boat trip for puffins (May–Aug)'],
      weatherHint: 'Coastal Atlantic breeze — wood burner & warm layers make island evenings unforgettable.',
    },
  },
  {
    match: /glencoe|invercoe|red squirrel/i,
    guide: {
      name: 'Glencoe Valley Basecamp',
      region: 'Scottish Highlands · Glencoe',
      mapsQuery: 'Glencoe, Argyll PH49 4HX',
      arrivalTip: 'Signal can dip through Rannoch Moor — save your pitch pin & arrival message offline before passing Tyndrum.',
      nearestSupplies: 'Ballachulish Co-op (5 mins) · Crafts & Things coffee & cake stop in Glencoe village.',
      localPicks: ['Clachaig Inn for fireside ales & live folk', 'Lost Valley (Coire Gabhail) dramatic morning hike', 'Signal Rock & An Torr woodland loop'],
      weatherHint: 'Highland glen microclimate — waterproof shell + Cosy dry robes recommended year-round.',
    },
  },
  {
    match: /durness|sango/i,
    guide: {
      name: 'Sango Sands · Durness',
      region: 'NC500 · Sutherland',
      mapsQuery: 'Sango Sands Oasis, Durness, Lairg IV27 4PZ',
      arrivalTip: 'Clifftop pitches overlook Sango Bay — arrive before dusk to catch the North Atlantic sunset.',
      nearestSupplies: 'Durness Spar & Cocoa Mountain (5 mins at Balnakeil Craft Village).',
      localPicks: ['Smoo Cave sea cavern walk', 'Cocoa Mountain hot chocolate at Balnakeil', 'Balnakeil Beach dunes at golden hour'],
      weatherHint: 'Exposed north coast — brisk sea breeze and huge starry skies.',
    },
  },
  {
    match: /sallochy|loch chon|luss|loch lomond/i,
    guide: {
      name: 'Loch Lomond Shores',
      region: 'Loch Lomond & The Trossachs',
      mapsQuery: 'Loch Lomond, Scotland',
      arrivalTip: 'If you are on the East Loch shore (Sallochy / Rowardennan), follow the B837 north from Drymen and watch for cyclists.',
      nearestSupplies: 'Drymen Spar & Bakery · Balmaha Oak Tree Inn shop.',
      localPicks: ['Conic Hill sunset ridge hike', 'Oak Tree Inn & Loch Lomond coffee roasters in Balmaha', 'Cold-water loch dip right at sunrise'],
      weatherHint: 'Calm loch mornings — pack Smidge for still dusk evenings May–September.',
    },
  },
];

export function resolveCampsiteGuide(campsiteLocation: string): CampsiteGuide {
  const loc = (campsiteLocation || '').trim();
  for (const entry of SITE_GUIDES) {
    if (entry.match.test(loc)) return entry.guide;
  }
  return {
    name: loc || 'Your Scottish Basecamp',
    region: 'Scotland · Cosy Canvas Co.',
    mapsQuery: loc ? `${loc}, Scotland` : 'Falkirk, Scotland',
    arrivalTip: 'Check your pitch message from our crew on arrival day — we’ll send your exact pitch number and any gate details directly.',
    nearestSupplies: 'Let us know via Morrisons Grocery Concierge if you’d like chilled drinks & breakfast staples waiting in your tent.',
    localPicks: ['Pack walking boots, swimmers & an extra cosy jumper', 'Check out our Cosy Journal for Highland hidden gems', 'WhatsApp our Falkirk team any time for local food tips'],
    weatherHint: 'Classic Scottish outdoors — warm layers for crisp evenings under canvas.',
  };
}

export function availableTripAddons(
  booking: BookingRecord,
  pricing: PricingSettings,
): TripUpgradeOption[] {
  const existingTitles = booking.addons.map((a) => a.title.toLowerCase());
  const has = (re: RegExp) => existingTitles.some((t) => re.test(t));
  const guests = Math.max(1, Number(booking.guests) || 2);
  const nights = Math.max(1, Number(booking.nights) || 2);
  const starlinkUnit = pricing.campingAddons.starlinkPerNight ?? 10;
  const movieNightPrice = pricing.campingAddons.movieNight ?? 45;
  const comfortUnit = pricing.campingAddons.comfortPack ?? 24;
  const woodburnerPrice = pricing.campingAddons.woodburner ?? 40;

  return [
    {
      id: 'woodburner',
      title: 'Wood-Burning Stove + Logs',
      tagline: 'Cosy frontier stove fitted with flue, fireguard & kiln-dried Scottish logs.',
      badge: 'Most Popular',
      price: woodburnerPrice,
      unitLabel: 'per stay',
      icon: 'fa-fire-flame-curved',
      alreadyIncluded: has(/wood\s*burner|stove|log\s*burner/i),
    },
    {
      id: 'starlink',
      title: 'Starlink Mini Wi-Fi Kit',
      tagline: 'High-speed satellite Wi-Fi even in remote glens & islands.',
      badge: `${nights} Night${nights === 1 ? '' : 's'}`,
      price: starlinkUnit * nights,
      unitLabel: `£${starlinkUnit} × ${nights}n`,
      icon: 'fa-satellite-dish',
      alreadyIncluded: has(/starlink|wi-?fi/i),
    },
    {
      id: 'comfort_pack',
      title: 'Scottish Comfort Pack',
      tagline: 'Oir handmade Scottish lip balm, cosy fleece throws & Highland hot-chocolate kit.',
      badge: `${guests} Guests`,
      price: comfortUnit * guests,
      unitLabel: `£${comfortUnit} × ${guests}`,
      icon: 'fa-mug-hot',
      alreadyIncluded: has(/comfort\s*pack|oir/i),
    },
    {
      id: 'movie_night',
      title: 'Canvas Cinema Projector',
      tagline: 'Portable projector, screen & Bluetooth speaker for rainy Highland nights.',
      badge: 'Family Hit',
      price: movieNightPrice,
      unitLabel: 'per stay',
      icon: 'fa-film',
      alreadyIncluded: has(/movie|cinema|projector/i),
    },
  ];
}
