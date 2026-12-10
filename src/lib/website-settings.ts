import { readJsonStore, runtimeSecret, writeJsonStore } from './cloud-kv';

export interface PitchedLocation {
  name: string;
  area: string;
}

export interface WebsiteSettings {
  /** WhatsApp number in international digits, e.g. 447700900000. Empty hides the button. */
  whatsappNumber: string;
  /** Link for "Leave a review". Empty falls back to the Google Places review link when configured. */
  googleReviewUrl: string;
  referral: {
    /** Discount for a friend who books with a referral code (once per friend email). */
    friendDiscountGbp: number;
    /** Credit added to the referrer once the friend's booking is paid. */
    referrerCreditGbp: number;
    /** Credit given to a guest who verifies their stay via the tent QR card. */
    rebookCreditGbp: number;
    /** Months before earned credit expires. */
    expiryMonths: number;
  };
  /** Locations we have delivered to, shown on the campsites page. */
  pitchedLocations: PitchedLocation[];
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_WEBSITE_SETTINGS: WebsiteSettings = {
  whatsappNumber: '',
  googleReviewUrl: '',
  referral: {
    friendDiscountGbp: 20,
    referrerCreditGbp: 20,
    rebookCreditGbp: 20,
    expiryMonths: 12,
  },
  pitchedLocations: [],
};

function mergeSettings(raw: Partial<WebsiteSettings> | null): WebsiteSettings {
  if (!raw) return structuredClone(DEFAULT_WEBSITE_SETTINGS);
  return {
    whatsappNumber: typeof raw.whatsappNumber === 'string' ? raw.whatsappNumber : '',
    googleReviewUrl: typeof raw.googleReviewUrl === 'string' ? raw.googleReviewUrl : '',
    referral: { ...DEFAULT_WEBSITE_SETTINGS.referral, ...raw.referral },
    pitchedLocations: Array.isArray(raw.pitchedLocations) ? raw.pitchedLocations : [],
    updatedAt: raw.updatedAt,
    updatedBy: raw.updatedBy,
  };
}

export async function getWebsiteSettings(): Promise<WebsiteSettings> {
  try {
    return mergeSettings(await readJsonStore<Partial<WebsiteSettings>>('websiteSettings'));
  } catch (error) {
    console.error('[website-settings] read failed', error);
    return structuredClone(DEFAULT_WEBSITE_SETTINGS);
  }
}

export async function saveWebsiteSettings(next: WebsiteSettings, updatedBy: string): Promise<WebsiteSettings> {
  const saved: WebsiteSettings = {
    ...mergeSettings(next),
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  const ok = await writeJsonStore('websiteSettings', saved);
  if (!ok) throw new Error('Could not save website settings.');
  return saved;
}

/** WhatsApp click-to-chat URL, or null while no number is set. */
export function whatsappUrl(settings: WebsiteSettings, message = 'Hi! I have a question about a Cosy Canvas stay.'): string | null {
  const digits = settings.whatsappNumber.replace(/\D/g, '');
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/** Review link: the Studio value first, then the Google Places review link if the place ID is configured. */
export async function googleReviewLink(settings: WebsiteSettings): Promise<string | null> {
  if (settings.googleReviewUrl.trim()) return settings.googleReviewUrl.trim();
  const placeId = await runtimeSecret('GOOGLE_PLACES_PLACE_ID');
  if (!placeId || placeId.includes('placeholder')) return null;
  return `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}`;
}
