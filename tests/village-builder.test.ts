import { beforeEach, describe, expect, it } from 'vitest';
import {
  calculateLogisticsFee,
  calculateVillageGuestPrice,
  suitableVillageTents,
  villageAvailability,
  villageOpsSummary,
} from '../src/lib/village-pricing';
import {
  addVillageWaitlist,
  buildVillageFromPreset,
  createVillage,
  getVillageBySlug,
  listVillages,
  updateVillage,
  upsertVillageDepositHold,
} from '../src/lib/village-store';
import { makeGuestBooking, resetEnv } from './helpers/harness';

beforeEach(() => {
  resetEnv();
});

const sampleWedding = () =>
  buildVillageFromPreset({
    name: 'Thomas & Darcey',
    preset: 'wedding',
    venueName: 'Comrie Croft',
    venuePostcode: 'PH7 4JZ',
    eventStartDate: '2027-06-18',
    eventEndDate: '2027-06-20',
    organiserName: 'Thomas & Darcey',
    organiserEmail: 'couple@example.com',
  });

describe('village presets & store', () => {
  it('creates a wedding village with 12-week deadline, 2 extras, and organiser token', async () => {
    const v = await createVillage(sampleWedding());
    expect(v.slug).toBe('thomas-darcey');
    expect(v.preset).toBe('wedding');
    expect(v.bookingDeadline).toBe('2027-03-26');
    expect(v.extras.map((e) => e.id)).toEqual(['comfort_pack', 'food_basket']);
    expect(v.organiserToken.length).toBeGreaterThanOrEqual(16);

    const loaded = await getVillageBySlug('thomas-darcey');
    expect(loaded?.name).toBe('Thomas & Darcey');
    expect((await listVillages()).length).toBe(1);
  });

  it('uses concierge fixed menu for endurance/festival presets', () => {
    const endurance = buildVillageFromPreset({
      name: 'Gravel North 2027',
      preset: 'endurance',
      venueName: 'Aviemore',
      eventStartDate: '2027-09-10',
      eventEndDate: '2027-09-12',
    });
    expect(endurance.extras.map((e) => e.id)).toEqual(['comfort_pack', 'concierge_menu']);
  });

  it('updates village settings, waitlist, and deposit holds without losing organiserToken', async () => {
    const v = await createVillage(sampleWedding());
    const updated = await updateVillage(v.slug, { status: 'live', maxTents5m: 15 }, 'Trystan');
    expect(updated?.status).toBe('live');
    expect(updated?.maxTents5m).toBe(15);
    expect(updated?.organiserToken).toBe(v.organiserToken);

    const wl = await addVillageWaitlist(v.slug, { name: 'Pat', email: 'pat@example.com', phone: '', guests: 2, notes: 'Please!' });
    expect(wl?.id).toMatch(/^wl_/);

    const hold = await upsertVillageDepositHold(v.slug, {
      bookingRef: 'CV-123456',
      amountGbp: 200,
      status: 'held',
      updatedAt: new Date().toISOString(),
    });
    expect(hold?.status).toBe('held');
  });
});

describe('village tent suitability & guest pricing', () => {
  it('offers 5M for 1-4 people and 6M for 4-6 people (no 4M)', () => {
    expect(suitableVillageTents(1)).toEqual(['5M']);
    expect(suitableVillageTents(3)).toEqual(['5M']);
    expect(suitableVillageTents(4)).toEqual(['5M', '6M']);
    expect(suitableVillageTents(5)).toEqual(['6M']);
  });

  it('prices 2-person base + extra guests + theme upgrade + max 2 extras', () => {
    const v = sampleWedding();
    const pkgId = v.nightPackages[0].id;
    const price = calculateVillageGuestPrice(v, {
      tentSize: '5M',
      guests: 4,
      nightPackageId: pkgId,
      theme: 'boho',
      extraIds: ['comfort_pack', 'food_basket'],
    });
    // 5M 2-night base: 119 + 69 = 188; +2 extra people * 40 = 80; boho = 35; comfort 35 + food 45 = 80
    expect(price.basePriceGbp).toBe(188);
    expect(price.extraGuestPriceGbp).toBe(80);
    expect(price.themePriceGbp).toBe(35);
    expect(price.extrasPriceGbp).toBe(80);
    expect(price.totalGbp).toBe(383);
  });
});

describe('logistics calculator, availability & ops outputs', () => {
  it('calculates base + mileage beyond 50m + overnights and applies reduction tiers', () => {
    const v = sampleWedding();
    v.logistics.milesOneWay = 80; // 30 billable miles * 1.5 = 45
    v.logistics.overnights = 1; // 1 * 120 = 120
    // gross = 350 + 45 + 120 = 515
    const at5 = calculateLogisticsFee(v, 5);
    expect(at5.grossFeeGbp).toBe(515);
    expect(at5.tierDiscountGbp).toBe(0);
    expect(at5.netFeeGbp).toBe(515);

    const at10 = calculateLogisticsFee(v, 10);
    expect(at10.tierDiscountGbp).toBe(150);
    expect(at10.netFeeGbp).toBe(365);

    const at15 = calculateLogisticsFee(v, 15);
    expect(at15.tierDiscountGbp).toBe(350);
    expect(at15.netFeeGbp).toBe(165);
  });

  it('computes availability, few-left flag, and ops kit/supplier/crew summary', () => {
    const v = sampleWedding();
    v.maxTents5m = 3;
    v.maxTents6m = 1;
    const bookings = [
      makeGuestBooking({ bookingRef: 'CV-1', eventSlug: v.slug, tentType: '5M Bell Tent', guests: 2, addons: [{ title: 'Comfort pack', price: 35 }] }),
      makeGuestBooking({ bookingRef: 'CV-2', eventSlug: v.slug, tentType: '6M Bell Tent', guests: 5, addons: [{ title: 'Morning food basket', price: 45 }] }),
    ];

    const avail = villageAvailability(v, bookings, new Date('2027-01-10T12:00:00Z'));
    expect(avail.booked5m).toBe(1);
    expect(avail.booked6m).toBe(1);
    expect(avail.remainingTotal).toBe(2);
    expect(avail.fewTentsLeft).toBe(true);
    expect(avail.soldOut).toBe(false);
    expect(avail.leadTimeNote).toContain('buy kit by');

    const ops = villageOpsSummary(v, bookings);
    expect(ops.totalTents).toBe(2);
    expect(ops.totalGuests).toBe(7);
    expect(ops.crewHoursTotal).toBe(4);
    expect(ops.supplierOrders.some((s) => s.supplier === 'Linen hire' && s.qty === 7)).toBe(true);
    expect(ops.supplierOrders.some((s) => s.item === 'Comfort pack sets' && s.qty === 1)).toBe(true);
  });
});
