import { randomInt } from 'node:crypto';
import { getBookingByRef } from './booking-store';
import {
  findGuestByReferralCode,
  getNormalizedGuestProfile,
  mutateGuestAccount,
  normalizeGuestEmail,
  type GuestCreditEntry,
  type GuestProfile,
} from './guest-store';
import { getWebsiteSettings, type WebsiteSettings } from './website-settings';

/** No 0/O or 1/I/L, so codes read clearly when spoken or printed. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function randomCode(length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

export function roundGbp(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Credit still counting towards the balance: earned credit that has not expired, less credit used. */
export function creditBalance(entries: GuestCreditEntry[], now = new Date()): number {
  const total = entries.reduce((sum, entry) => {
    if (entry.amountGbp < 0) return sum + entry.amountGbp;
    if (entry.expiresAt && new Date(entry.expiresAt).getTime() <= now.getTime()) return sum;
    return sum + entry.amountGbp;
  }, 0);
  return roundGbp(Math.max(0, total));
}

export function expiryFrom(settings: WebsiteSettings, from = new Date()): string {
  const d = new Date(from);
  d.setMonth(d.getMonth() + settings.referral.expiryMonths);
  return d.toISOString();
}

/** Returns the guest's referral code, creating a unique one the first time it is needed. */
export async function getOrCreateReferralCode(email: string): Promise<string> {
  const profile = await getNormalizedGuestProfile(email);
  if (profile.referralCode) return profile.referralCode;

  let code = '';
  for (let attempt = 0; attempt < 5 && !code; attempt += 1) {
    const candidate = randomCode(6);
    if (!(await findGuestByReferralCode(candidate))) code = candidate;
  }
  if (!code) throw new Error('Could not create a referral code. Please try again.');

  const saved = await mutateGuestAccount(email, (current) =>
    current.referralCode ? null : { ...current, referralCode: code },
  );
  return saved?.referralCode || code;
}

export interface CheckoutCreditPlan {
  /** Total discount taken off the amount due today. */
  discountGbp: number;
  /** Part of the discount that came from the guest's own credit balance. */
  creditUsedGbp: number;
  /** Part of the discount from a friend's referral code. */
  friendDiscountGbp: number;
  referralCode: string;
  referrerEmail: string;
  availableCreditGbp: number;
}

/**
 * Work out how much credit and referral discount applies to a checkout.
 * Throws a user-facing Error when the referral code can't be used.
 */
export async function planCheckoutCredit(input: {
  email: string;
  referralCode?: string;
  amountDueGbp: number;
  settings?: WebsiteSettings;
}): Promise<CheckoutCreditPlan> {
  const settings = input.settings ?? (await getWebsiteSettings());
  const email = normalizeGuestEmail(input.email);
  const profile = await getNormalizedGuestProfile(email);
  const availableCreditGbp = creditBalance(profile.credits);

  const code = (input.referralCode || '').trim().toUpperCase();
  let referrer: GuestProfile | null = null;
  if (code) {
    referrer = await findGuestByReferralCode(code);
    if (!referrer) throw new Error("That referral code isn't recognised. Check it, or leave the field empty.");
    if (normalizeGuestEmail(referrer.email) === email) throw new Error("You can't use your own referral code.");
    if (profile.referredBy) throw new Error('A referral code has already been used on your account.');
  }

  const friendDiscount = referrer ? settings.referral.friendDiscountGbp : 0;
  const discountGbp = roundGbp(Math.min(availableCreditGbp + friendDiscount, Math.max(0, input.amountDueGbp)));
  const creditUsedGbp = roundGbp(Math.min(availableCreditGbp, discountGbp));
  return {
    discountGbp,
    creditUsedGbp,
    friendDiscountGbp: roundGbp(discountGbp - creditUsedGbp),
    referralCode: referrer ? code : '',
    referrerEmail: referrer ? referrer.email : '',
    availableCreditGbp,
  };
}

/**
 * Called from the Stripe webhook once a booking is paid. Each write is keyed by session id,
 * so a retried webhook cannot spend credit twice or reward a referral twice.
 */
export async function settleCheckoutCredit(input: {
  sessionId: string;
  email: string;
  creditUsedGbp: number;
  referralCode: string;
  referrerEmail: string;
  bookingRef: string;
}): Promise<void> {
  const email = normalizeGuestEmail(input.email);
  const settings = await getWebsiteSettings();

  if (input.creditUsedGbp > 0) {
    await mutateGuestAccount(email, (profile) => {
      if (profile.credits.some((entry) => entry.ref === `checkout:${input.sessionId}`)) return null;
      return {
        ...profile,
        credits: [
          ...profile.credits,
          entryFor('used', -input.creditUsedGbp, `checkout:${input.sessionId}`, `Used on booking ${input.bookingRef}`, email),
        ],
      };
    });
  }

  if (input.referralCode) {
    await mutateGuestAccount(email, (profile) => {
      if (profile.referredBy) return null;
      return { ...profile, referredBy: input.referralCode };
    });
  }

  const referrer = normalizeGuestEmail(input.referrerEmail || '');
  if (referrer && referrer !== email && settings.referral.referrerCreditGbp > 0) {
    await mutateGuestAccount(referrer, (profile) => {
      const ref = `referral:${input.sessionId}`;
      if (profile.credits.some((entry) => entry.ref === ref)) return null;
      return {
        ...profile,
        credits: [
          ...profile.credits,
          {
            ...entryFor('referral_reward', settings.referral.referrerCreditGbp, ref, `Friend ${email} paid for booking ${input.bookingRef}`, 'system'),
            expiresAt: expiryFrom(settings),
          },
        ],
      };
    });
  }
}

function entryFor(
  kind: GuestCreditEntry['kind'],
  amountGbp: number,
  ref: string,
  note: string,
  createdBy: string,
): GuestCreditEntry {
  return {
    id: `cr_${randomCode(10)}`,
    kind,
    amountGbp: roundGbp(amountGbp),
    createdAt: new Date().toISOString(),
    ref,
    note,
    createdBy,
  };
}

export type RebookClaim =
  | { ok: true; alreadyClaimed: boolean; referralCode: string; balanceGbp: number; rebookCreditGbp: number }
  | { ok: false; reason: 'not_found' | 'email_mismatch' };

/**
 * Tent QR card: the guest proves they stayed by giving their booking ref and the email on it.
 * Issues the rebook credit once per booking and returns the guest's referral code.
 */
export async function claimRebookCredit(bookingRef: string, email: string): Promise<RebookClaim> {
  const ref = bookingRef.trim().toUpperCase();
  const booking = await getBookingByRef(ref);
  if (!booking) return { ok: false, reason: 'not_found' };
  const guestEmail = normalizeGuestEmail(email);
  if (normalizeGuestEmail(booking.customerEmail || '') !== guestEmail) return { ok: false, reason: 'email_mismatch' };

  const settings = await getWebsiteSettings();
  const creditRef = `rebook:${ref}`;
  let alreadyClaimed = false;

  const saved = await mutateGuestAccount(guestEmail, (profile) => {
    if (profile.credits.some((entry) => entry.ref === creditRef)) {
      alreadyClaimed = true;
      return null;
    }
    if (settings.referral.rebookCreditGbp <= 0) return null;
    return {
      ...profile,
      credits: [
        ...profile.credits,
        {
          ...entryFor('rebook_offer', settings.referral.rebookCreditGbp, creditRef, `Thanks for staying (booking ${ref})`, 'system'),
          expiresAt: expiryFrom(settings),
        },
      ],
    };
  });

  const referralCode = await getOrCreateReferralCode(guestEmail);
  return {
    ok: true,
    alreadyClaimed,
    referralCode,
    balanceGbp: creditBalance(saved?.credits ?? []),
    rebookCreditGbp: settings.referral.rebookCreditGbp,
  };
}

/** Studio manual adjustment. Positive adds credit, negative removes it. Always keeps a note. */
export async function adjustGuestCredit(
  email: string,
  amountGbp: number,
  note: string,
  by: string,
): Promise<GuestProfile> {
  const settings = await getWebsiteSettings();
  const saved = await mutateGuestAccount(email, (profile) => ({
    ...profile,
    credits: [
      ...profile.credits,
      {
        ...entryFor('manual', amountGbp, `manual:${randomCode(8)}`, note, by),
        expiresAt: amountGbp > 0 ? expiryFrom(settings) : undefined,
      },
    ],
  }));
  if (!saved) throw new Error('Guest not found.');
  return saved;
}
