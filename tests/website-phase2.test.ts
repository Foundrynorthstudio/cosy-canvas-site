import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { APIContext } from 'astro';
import * as enquiryRoute from '../src/pages/api/enquiry';
import { addEnquiry, countNewEnquiries, listEnquiries, setEnquiryStatus } from '../src/lib/enquiry-store';
import { normalizeGuestEmail } from '../src/lib/guest-store';
import { canApprove, sniffImage, type GuestPhoto } from '../src/lib/guest-photos';
import { adjustGuestCredit, creditBalance, getOrCreateReferralCode, planCheckoutCredit, settleCheckoutCredit } from '../src/lib/referrals';
import { DEFAULT_WEBSITE_SETTINGS, googleReviewLink, saveWebsiteSettings, whatsappUrl } from '../src/lib/website-settings';
import { draftNudge, listOpenStartedCheckouts, markCheckoutPaid, recordStartedCheckout, setCheckoutStatus } from '../src/lib/started-checkouts';
import { makeGuestBooking, resetEnv } from './helpers/harness';
import type { FakeKV } from './helpers/fake-kv';
import { env } from './helpers/cloudflare-workers';

let kv: FakeKV;
beforeEach(() => {
  kv = resetEnv({
    bookings: [makeGuestBooking({ bookingRef: 'CC-700001', customerEmail: 'friend@example.com', customerName: 'Fiona Friend' })],
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('image sniffing', () => {
  const bytes = (...values: number[]) => new Uint8Array(values);
  const ascii = (text: string) => new Uint8Array([...text].map((c) => c.charCodeAt(0)));

  it('accepts real JPEG, PNG, WebP and HEIC signatures', () => {
    expect(sniffImage(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0))).toEqual({ ok: true, contentType: 'image/jpeg' });
    expect(sniffImage(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toEqual({ ok: true, contentType: 'image/png' });
    expect(sniffImage(new Uint8Array([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP')]))).toEqual({ ok: true, contentType: 'image/webp' });
    expect(sniffImage(new Uint8Array([0, 0, 0, 24, ...ascii('ftypheic'), 0, 0, 0, 0]))).toEqual({ ok: true, contentType: 'image/heic' });
  });

  it('rejects HTML, scripts and short files even when the name says .jpg', () => {
    expect(sniffImage(ascii('<html><script>alert(1)</script>'))).toEqual({ ok: false });
    expect(sniffImage(bytes(0xff, 0xd8))).toEqual({ ok: false });
    expect(sniffImage(new Uint8Array())).toEqual({ ok: false });
  });

  it('a photo only counts for public approval when the guest ticked consent', () => {
    const base = { kind: 'guest', status: 'pending', marketingConsent: false } as unknown as GuestPhoto;
    expect(canApprove(base)).toBe(false);
    expect(canApprove({ ...base, marketingConsent: true })).toBe(true);
    expect(canApprove({ ...base, kind: 'couple', marketingConsent: false })).toBe(false);
  });
});

describe('credit balance', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const entry = (amountGbp: number, expiresAt?: string) => ({
    id: 'x',
    kind: amountGbp < 0 ? ('used' as const) : ('referral_reward' as const),
    amountGbp,
    createdAt: now.toISOString(),
    ref: `r${amountGbp}${expiresAt ?? ''}`,
    note: '',
    createdBy: 'test',
    expiresAt,
  });

  it('adds unexpired credit and takes off credit used', () => {
    const entries = [entry(20, '2027-06-01T00:00:00Z'), entry(20, '2027-06-01T00:00:00Z'), entry(-15)];
    expect(creditBalance(entries, now)).toBe(25);
  });

  it('ignores earned credit past its expiry date', () => {
    expect(creditBalance([entry(20, '2026-01-01T00:00:00Z'), entry(10, '2027-01-01T00:00:00Z')], now)).toBe(10);
  });

  it('never goes below zero', () => {
    expect(creditBalance([entry(10, '2027-01-01T00:00:00Z'), entry(-30)], now)).toBe(0);
  });
});

describe('enquiries', () => {
  it('stores a new enquiry as new, then handled, and counts it correctly', async () => {
    const enquiry = await addEnquiry({
      name: 'Alex Camper',
      email: 'alex@example.com',
      phone: '',
      type: 'camping',
      message: 'Two nights near Stirling in June',
      page: '/camping-hire',
    });
    expect(enquiry.status).toBe('new');
    expect(await countNewEnquiries()).toBe(1);

    const handled = await setEnquiryStatus(enquiry.id, 'handled', 'Trystan');
    expect(handled?.status).toBe('handled');
    expect(handled?.handledBy).toBe('Trystan');
    expect(await countNewEnquiries()).toBe(0);
    expect((await listEnquiries()).map((e) => e.id)).toEqual([enquiry.id]);
  });

  it('returns null for an unknown enquiry id', async () => {
    expect(await setEnquiryStatus('enq_missing', 'handled', 'Trystan')).toBeNull();
  });

  it('public form: saves a valid enquiry, rejects bad email, and quietly drops honeypot submissions', async () => {
    const post = (body: unknown) =>
      enquiryRoute.POST({
        request: new Request('https://cosycanvasco.com/api/enquiry', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.5' },
          body: JSON.stringify(body),
        }),
      } as unknown as APIContext);

    const ok = await post({ name: 'Sam Tent', email: 'sam@example.com', phone: '07700 900123', type: 'kids_party', message: 'Birthday sleepover for 6 kids', page: '/parties' });
    expect(ok.status).toBe(201);
    expect(await countNewEnquiries()).toBe(1);

    const bad = await post({ name: 'Sam Tent', email: 'not-an-email', type: 'camping', message: 'Hello there, we would like a tent' });
    expect(bad.status).toBe(400);

    const bot = await post({ name: 'Bot Person', email: 'bot@example.com', type: 'other', message: 'Buy cheap links here now', website: 'http://spam.example' });
    expect(bot.status).toBe(200);
    expect(await countNewEnquiries()).toBe(1);
  });
});

describe('unfinished checkouts', () => {
  const base = {
    bookingRef: 'CC-810001',
    name: 'Jamie Paused',
    email: 'jamie@example.com',
    phone: '',
    tentType: '5M Bell Tent',
    checkinDate: '2027-06-12',
    checkoutDate: '2027-06-14',
    campsiteLocation: 'Loch Lomond',
    depositAmount: 59.5,
  };

  it('lists open checkouts and removes them once paid', async () => {
    await recordStartedCheckout(base);
    expect((await listOpenStartedCheckouts()).map((c) => c.bookingRef)).toEqual(['CC-810001']);
    await markCheckoutPaid('CC-810001');
    expect(await listOpenStartedCheckouts()).toEqual([]);
  });

  it('dismissed and nudged states are kept, and reopening brings it back', async () => {
    await recordStartedCheckout(base);
    const nudged = await setCheckoutStatus('CC-810001', 'nudged');
    expect(nudged?.nudgedAt).toBeTruthy();
    expect((await listOpenStartedCheckouts()).length).toBe(1);

    await setCheckoutStatus('CC-810001', 'dismissed');
    expect(await listOpenStartedCheckouts()).toEqual([]);

    await setCheckoutStatus('CC-810001', 'reopen');
    expect((await listOpenStartedCheckouts()).length).toBe(1);
  });

  it('does not overwrite a paid checkout when a duplicate record arrives', async () => {
    await recordStartedCheckout(base);
    await markCheckoutPaid('CC-810001');
    await recordStartedCheckout(base);
    expect(await listOpenStartedCheckouts()).toEqual([]);
  });

  it('drafts a nudge from the guest name, tent and dates, with no template gaps', () => {
    const draft = draftNudge({
      ...base,
      status: 'open',
      createdAt: '',
      updatedAt: '',
    });
    expect(draft).toContain('Hi Jamie,');
    expect(draft).toContain('5M Bell Tent');
    expect(draft).toContain('2027-06-12 to 2027-06-14');
    expect(draft).not.toContain('undefined');
    expect(draft).toContain('Trystan');
  });
});

describe('website settings helpers', () => {
  it('builds a WhatsApp link only once a real number is set', () => {
    expect(whatsappUrl(DEFAULT_WEBSITE_SETTINGS)).toBeNull();
    const url = whatsappUrl({ ...DEFAULT_WEBSITE_SETTINGS, whatsappNumber: '+44 7700 900123' }, 'Hi & hello');
    expect(url).toBe('https://wa.me/447700900123?text=Hi%20%26%20hello');
  });

  it('uses the Studio review link first, then the Places review link when configured', async () => {
    expect(await googleReviewLink(DEFAULT_WEBSITE_SETTINGS)).toBeNull();
    env.GOOGLE_PLACES_PLACE_ID = 'ChIJ_test_place';
    expect(await googleReviewLink(DEFAULT_WEBSITE_SETTINGS)).toContain('placeid=ChIJ_test_place');
    expect(await googleReviewLink({ ...DEFAULT_WEBSITE_SETTINGS, googleReviewUrl: 'https://g.page/r/custom/review' })).toBe(
      'https://g.page/r/custom/review',
    );
  });

  it('saves settings with the referral defaults merged in', async () => {
    const saved = await saveWebsiteSettings({ ...DEFAULT_WEBSITE_SETTINGS, referral: { ...DEFAULT_WEBSITE_SETTINGS.referral, expiryMonths: 6 } }, 'Trystan');
    expect(saved.referral.expiryMonths).toBe(6);
    expect(saved.updatedBy).toBe('Trystan');
  });
});

describe('referral codes and checkout credit', () => {
  const referrer = 'refer@example.com';
  const friend = 'friend@example.com';

  it('creates one stable referral code per guest', async () => {
    const first = await getOrCreateReferralCode(referrer);
    expect(first).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(await getOrCreateReferralCode(referrer)).toBe(first);
  });

  it('applies account credit automatically for the same email, capped at the amount due', async () => {
    await adjustGuestCredit(friend, 30, 'Goodwill', 'Trystan');
    const plan = await planCheckoutCredit({ email: friend, amountDueGbp: 20 });
    expect(plan.availableCreditGbp).toBe(30);
    expect(plan.discountGbp).toBe(20);
    expect(plan.creditUsedGbp).toBe(20);
    expect(plan.friendDiscountGbp).toBe(0);
  });

  it('a friend code gives the friend a discount, and the referrer is rewarded once the friend pays', async () => {
    const code = await getOrCreateReferralCode(referrer);
    const plan = await planCheckoutCredit({ email: friend, referralCode: code.toLowerCase(), amountDueGbp: 59.5 });
    expect(plan.referrerEmail).toBe(referrer);
    expect(plan.discountGbp).toBe(20);
    expect(plan.friendDiscountGbp).toBe(20);

    await settleCheckoutCredit({
      sessionId: 'cs_test_1',
      email: friend,
      creditUsedGbp: plan.creditUsedGbp,
      referralCode: code,
      referrerEmail: referrer,
      bookingRef: 'CC-700001',
    });
    // Running the same webhook again must not pay the referrer twice.
    await settleCheckoutCredit({
      sessionId: 'cs_test_1',
      email: friend,
      creditUsedGbp: plan.creditUsedGbp,
      referralCode: code,
      referrerEmail: referrer,
      bookingRef: 'CC-700001',
    });

    const referrerProfile = JSON.parse(kv.data.get('guest-crm-v1.json') || '{}').profiles.find(
      (p: { email: string }) => p.email === normalizeGuestEmail(referrer),
    );
    expect(creditBalance(referrerProfile.credits)).toBe(20);
    const friendProfile = JSON.parse(kv.data.get('guest-crm-v1.json') || '{}').profiles.find(
      (p: { email: string }) => p.email === normalizeGuestEmail(friend),
    );
    expect(friendProfile.referredBy).toBe(code);
  });

  it('refuses unknown codes, a guest using their own code, and a second referral', async () => {
    const code = await getOrCreateReferralCode(referrer);
    await expect(planCheckoutCredit({ email: friend, referralCode: 'ZZZZZZ', amountDueGbp: 50 })).rejects.toThrow(/isn't recognised/);
    await expect(planCheckoutCredit({ email: referrer, referralCode: code, amountDueGbp: 50 })).rejects.toThrow(/own referral code/);

    await settleCheckoutCredit({
      sessionId: 'cs_test_2',
      email: friend,
      creditUsedGbp: 0,
      referralCode: code,
      referrerEmail: referrer,
      bookingRef: 'CC-700001',
    });
    await expect(planCheckoutCredit({ email: friend, referralCode: code, amountDueGbp: 50 })).rejects.toThrow(/already been used/);
  });

  it('spending credit is recorded once per session, so a retried webhook cannot spend it twice', async () => {
    await adjustGuestCredit(friend, 40, 'Goodwill', 'Trystan');
    const args = { sessionId: 'cs_spend_1', email: friend, creditUsedGbp: 25, referralCode: '', referrerEmail: '', bookingRef: 'CC-700001' };
    await settleCheckoutCredit(args);
    await settleCheckoutCredit(args);
    const profile = JSON.parse(kv.data.get('guest-crm-v1.json') || '{}').profiles.find(
      (p: { email: string }) => p.email === normalizeGuestEmail(friend),
    );
    expect(creditBalance(profile.credits)).toBe(15);
  });

  it('manual credit needs a non-zero amount and is kept in the ledger with its reason', async () => {
    const profile = await adjustGuestCredit(friend, -5, 'Correction after duplicate credit', 'Trystan');
    expect(profile.credits.at(-1)).toMatchObject({ kind: 'manual', amountGbp: -5, note: 'Correction after duplicate credit', createdBy: 'Trystan' });
  });
});
