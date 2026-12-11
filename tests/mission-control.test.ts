import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import type { BookingRecord } from '../src/lib/booking';
import { capturePaidBooking } from '../src/lib/booking-capture';
import { getBookingByRef, upsertBooking } from '../src/lib/booking-store';
import {
  buildCursorWorkPlanPrompt,
  createFeatureRequestFromStudio,
  parseRawPastedRequest,
  updateFeatureRequestFromStudio,
} from '../src/lib/feature-request-store';
import {
  availableTripAddons,
  checkinCompletionCount,
  guestPortalToken,
  resolveCampsiteGuide,
  resolveSetupTracker,
  verifyGuestPortalToken,
} from '../src/lib/guest-portal';
import { DEFAULT_PRICING_SETTINGS } from '../src/lib/pricing-settings';
import { resetEnv } from './helpers/harness';

beforeEach(() => {
  resetEnv();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function sampleBooking(overrides: Partial<BookingRecord> = {}): BookingRecord {
  const now = new Date().toISOString();
  return {
    bookingRef: 'CC-2026-888',
    createdAt: now,
    updatedAt: now,
    customerName: 'Fiona MacLeod',
    customerEmail: 'fiona@highlands.scot',
    customerPhone: '07700900111',
    customerAddress: '10 Glen Road, Stirling',
    campsiteLocation: 'Cobleland Campsite, Gartmore',
    specialRequests: '',
    internalNotes: '',
    checkinDate: '2026-07-10',
    checkoutDate: '2026-07-13',
    nights: 3,
    guests: 4,
    tentType: '5M Bell Tent',
    beddingTier: 'Luxury Bedding',
    beddingPrice: 120,
    addons: [{ title: 'Wood-Burning Stove + Logs', price: 40 }],
    fulfillment: 'Cosy Camping Deluxe Setup & Pitching',
    fulfillmentPrice: 180,
    totalRentalPrice: 540,
    depositPercent: 50,
    depositAmount: 270,
    securityDeposit: 200,
    totalPaidToday: 270,
    remainingBalance: 270,
    balanceDueDate: '2026-06-26',
    amountRefunded: 0,
    stripeSessionId: 'cs_test_1',
    stripePaymentIntentId: 'pi_test_1',
    emails: {},
    ...overrides,
  };
}

describe('Dev Loop & Studio Feature Requests', () => {
  it('parses raw pasted WhatsApp/Claude notes into structured title, problem, and proposal', () => {
    const parsed = parseRawPastedRequest(
      '- Add gate code box to Cobleland bookings\nGuests arriving after 5pm need the Forestry Scotland barrier code.\nShow it on the guest portal.',
    );
    expect(parsed.title).toBe('Add gate code box to Cobleland bookings');
    expect(parsed.problem).toContain('barrier code');
    expect(parsed.proposal).toContain('guest portal');
  });

  it('creates requests from Studio UI, updates workPlan & commitSha, and formats Cursor prompt', async () => {
    const created = await createFeatureRequestFromStudio({
      rawText: 'One-click Cobleland pitch photo button\nLet crew upload a photo from their phone.',
      area: 'ops',
      kind: 'feature',
      priority: 'urgent',
      pageUrl: '/studio/ops',
      submittedBy: 'Trystan',
    });

    expect(created.id).toBe('FR-0001');
    expect(created.source).toBe('studio_ui');
    expect(created.pageUrl).toBe('/studio/ops');

    const updated = await updateFeatureRequestFromStudio(created.id, 'Jeremie', {
      status: 'in_progress',
      workPlan: [
        { id: 's1', text: 'Add pitchPhotoUrl field to BookingRecord', done: true },
        { id: 's2', text: 'Render pitch photo banner on /trip/[ref]', done: false },
      ],
      commitSha: '9a8b7c1',
      comment: 'Shipping this afternoon.',
    });

    expect(updated).not.toBeNull();
    expect(updated!.status).toBe('in_progress');
    expect(updated!.workPlan).toHaveLength(2);
    expect(updated!.commitSha).toBe('9a8b7c1');

    const prompt = buildCursorWorkPlanPrompt(updated!);
    expect(prompt).toContain('FR-0001');
    expect(prompt).toContain('- [x] Add pitchPhotoUrl field');
    expect(prompt).toContain('- [ ] Render pitch photo banner');
    expect(prompt).toContain('Shipping this afternoon.');
  });
});

describe('Customer Trip Control Deck & Add-On Capture', () => {
  it('signs and verifies guest magic-link tokens bound to ref + email', async () => {
    const token = await guestPortalToken('CC-2026-888', 'fiona@highlands.scot');
    expect(await verifyGuestPortalToken('CC-2026-888', 'FIONA@HIGHLANDS.SCOT', token)).toBe(true);
    expect(await verifyGuestPortalToken('CC-2026-888', 'other@example.com', token)).toBe(false);
    expect(await verifyGuestPortalToken('CC-2026-999', 'fiona@highlands.scot', token)).toBe(false);
  });

  it('tracks 5-step campsite setup vs 4-step DIY self-collect readiness and check-in progress', () => {
    const pitched = sampleBooking({
      setupStage: 'pitched',
      crewNote: 'Pitched on #14 overlooking the river!',
      checkin: {
        guestsConfirmed: true,
        dietaryConfirmed: true,
        eta: '4:30pm',
        termsSignedAt: '2026-07-01T10:00:00.000Z',
      },
    });
    expect(checkinCompletionCount(pitched)).toEqual({ done: 4, total: 4 });
    const fullTracker = resolveSetupTracker(pitched);
    expect(fullTracker.isDiy).toBe(false);
    expect(fullTracker.steps).toHaveLength(5);
    expect(fullTracker.steps[4]).toMatchObject({ id: 'pitched', state: 'active' });

    const diy = sampleBooking({ fulfillment: 'DIY Self-Collect (Falkirk)', setupStage: 'depot_ready' });
    const diyTracker = resolveSetupTracker(diy);
    expect(diyTracker.isDiy).toBe(true);
    expect(diyTracker.steps).toHaveLength(4);
    expect(diyTracker.steps[3]).toMatchObject({ id: 'depot_ready', state: 'active' });
  });

  it('resolves campsite guides and marks existing add-ons as alreadyIncluded', () => {
    const guide = resolveCampsiteGuide('Cobleland Campsite, Gartmore');
    expect(guide.name).toBe('Cobleland Campsite');
    expect(guide.localPicks.length).toBeGreaterThan(0);

    const upgrades = availableTripAddons(sampleBooking(), DEFAULT_PRICING_SETTINGS);
    const stove = upgrades.find((u) => u.id === 'woodburner');
    const starlink = upgrades.find((u) => u.id === 'starlink');
    const comfort = upgrades.find((u) => u.id === 'comfort_pack');
    expect(stove?.alreadyIncluded).toBe(true);
    expect(starlink?.alreadyIncluded).toBe(false);
    expect(starlink?.price).toBe(DEFAULT_PRICING_SETTINGS.campingAddons.starlinkPerNight * 3);
    expect(comfort?.price).toBe(DEFAULT_PRICING_SETTINGS.campingAddons.comfortPack * 4);
    for (const up of upgrades) {
      expect(Number.isFinite(up.price) && up.price > 0).toBe(true);
    }
  });

  it('captures paid Trip Portal add-ons idempotently without duplicating on webhook retry', async () => {
    await upsertBooking(sampleBooking());
    const fakeSession = {
      id: 'cs_addon_123',
      amount_total: 4500,
      payment_status: 'paid',
      metadata: {
        type: 'addon',
        bookingRef: 'CC-2026-888',
        addonId: 'starlink',
        addonTitle: 'Starlink Mini Wi-Fi Kit',
        addonPrice: '45',
      },
    } as unknown as Stripe.Checkout.Session;

    await capturePaidBooking(fakeSession);
    await capturePaidBooking(fakeSession); // duplicate retry

    const saved = await getBookingByRef('CC-2026-888');
    expect(saved).toBeDefined();
    expect(saved!.addons).toHaveLength(2);
    expect(saved!.addons[1]).toEqual({ title: 'Starlink Mini Wi-Fi Kit', price: 45 });
    expect(saved!.totalRentalPrice).toBe(585);
    expect(saved!.totalPaidToday).toBe(315);
  });
});
