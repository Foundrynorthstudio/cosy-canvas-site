import { describe, expect, it } from 'vitest';
import {
  calculateBookingPrice,
  calculateNearestBaseTravel,
  isColdNightSuggested,
  isIslandOrRemotePostcode,
  suitableTentSizes,
} from '../src/lib/booking-pricing';
import { DEFAULT_PRICING_SETTINGS } from '../src/lib/pricing-settings';

describe('booking pricing (FR-0004)', () => {
  it('prices 5M and 6M by first night + extra nights with no multi-night discount', () => {
    const fiveM = calculateBookingPrice({
      guests: 2,
      tentSize: '5M',
      nights: 3,
      bedding: 'none',
      fulfillment: 'deluxe',
      travelFee: 100,
    });
    expect(fiveM.baseTentPrice).toBe(119 + 69 * 2); // 257
    expect(fiveM.discountedTentPrice).toBe(257);
    expect(fiveM.totalRentalPrice).toBe(357);

    const sixM = calculateBookingPrice({
      guests: 5,
      tentSize: '6M',
      nights: 2,
      bedding: 'none',
      fulfillment: 'deluxe',
      travelFee: 120,
    });
    expect(sixM.baseTentPrice).toBe(169 + 89); // 258
    expect(sixM.totalRentalPrice).toBe(378);
  });

  it('applies early bird to tent hire only, not bedding, add-ons or travel', () => {
    const res = calculateBookingPrice(
      {
        guests: 2,
        tentSize: '5M',
        nights: 2,
        checkinDate: '2027-07-10',
        bedding: 'camp_bed',
        coldNightBeds: 2,
        fulfillment: 'deluxe',
        addons: { woodburner: true },
        travelFee: 100,
      },
      DEFAULT_PRICING_SETTINGS,
      new Date('2026-12-10T12:00:00Z'),
    );
    expect(res.baseTentPrice).toBe(188);
    expect(res.earlyBirdRate).toBe(0.15);
    expect(res.discountedTentPrice).toBe(159.8);
    expect(res.beddingPrice).toBe(50);
    expect(res.coldNightPrice).toBe(40);
    expect(res.addonsTotal).toBe(40);
    expect(res.fulfillmentPrice).toBe(100);
    expect(res.totalRentalPrice).toBe(389.8);
  });

  it('takes £40 off first night for self-collect and disables made-up bed on DIY', () => {
    const res = calculateBookingPrice({
      guests: 2,
      tentSize: '5M',
      nights: 1,
      bedding: 'made_up',
      fulfillment: 'diy',
    });
    expect(res.baseTentPrice).toBe(79);
    expect(res.beddingTitle).toBe('Camp bed');
    expect(res.beddingPrice).toBe(50);
    expect(res.fulfillmentPrice).toBe(0);
  });

  it('prices kids party daytime & sleepover packages, sleeping bag cap, early bird, and party add-ons', () => {
    // Daytime party (up to 4h): £219 for 5M (up to 10 kids), +£60 for 6M
    const daytime = calculateBookingPrice({
      mode: 'party',
      partyType: 'daytime',
      guests: 10,
      tentSize: '5M',
      nights: 1,
      bedding: 'none',
      fulfillment: 'deluxe',
      addons: { party_movie: true, party_pack: true, midnight_feast: true },
      travelFee: 0,
    });
    expect(daytime.baseTentPrice).toBe(219);
    // Midnight feast is disabled ("Coming soon") until enabled in Studio.
    expect(daytime.addonsTotal).toBe(45 + 6 * 10);
    expect(daytime.selectedAddons.map((a) => a.key)).toEqual(['party_movie', 'party_pack']);
    expect(daytime.totalRentalPrice).toBe(219 + 105);

    // Sleepover (1 night): £295 up to 6 kids, +£24 extra child, +£89 extra night, +£60 6M upgrade, £12 sleeping bags capped at stock
    const customStock = structuredClone(DEFAULT_PRICING_SETTINGS);
    customStock.partyPackages.sleepingBagStock = 5;
    customStock.partyAddons.midnightFeastEnabled = true;
    const sleepover = calculateBookingPrice(
      {
        mode: 'party',
        partyType: 'sleepover',
        guests: 8,
        tentSize: '6M',
        nights: 2,
        checkinDate: '2027-07-10',
        sleepingBags: 8,
        bedding: 'none',
        fulfillment: 'deluxe',
        addons: { party_movie: true, party_pack: true, midnight_feast: true },
        travelFee: 51,
      },
      customStock,
      new Date('2026-12-10T12:00:00Z'),
    );
    // Package: £295 + 2*£24 (£48) + 1*£89 + £60 (6M) = £492
    expect(sleepover.baseTentPrice).toBe(492);
    // 15% early bird applies to package price only
    expect(sleepover.earlyBirdRate).toBe(0.15);
    expect(sleepover.discountedTentPrice).toBe(418.2);
    // Sleeping bags capped at stock (5) * £12 = £60
    expect(sleepover.sleepingBags).toBe(5);
    expect(sleepover.sleepingBagsPrice).toBe(60);
    // Add-ons: £45 movie + (6 + 8) * 8 = £157
    expect(sleepover.addonsTotal).toBe(157);
    expect(sleepover.totalRentalPrice).toBe(418.2 + 60 + 157 + 51);
  });

  it('prices comfort pack per guest (£24) and keeps food basket disabled until enabled in Studio', () => {
    const disabled = calculateBookingPrice({
      guests: 4,
      nights: 2,
      bedding: 'none',
      fulfillment: 'deluxe',
      addons: { comfort_pack: true, food_basket: true, movie_night: true },
    });
    expect(disabled.addonsTotal).toBe(24 * 4 + 45);
    expect(disabled.selectedAddons.map((a) => a.key)).toEqual(['comfort_pack', 'movie_night']);

    const enabledSettings = structuredClone(DEFAULT_PRICING_SETTINGS);
    enabledSettings.campingAddons.foodBasketEnabled = true;
    const enabled = calculateBookingPrice(
      {
        guests: 4,
        nights: 2,
        bedding: 'none',
        fulfillment: 'deluxe',
        addons: { food_basket: true },
      },
      enabledSettings,
    );
    // £34 for two + £12 * 2 extra guests = £58
    expect(enabled.addonsTotal).toBe(58);
  });

  it('enforces camping and kids party tent capacities', () => {
    expect(suitableTentSizes(2, 'camping')).toEqual(['5M']);
    expect(suitableTentSizes(4, 'camping')).toEqual(['5M']);
    expect(suitableTentSizes(5, 'camping')).toEqual(['6M']);
    expect(suitableTentSizes(4, 'party')).toEqual(['5M']);
    expect(suitableTentSizes(8, 'party')).toEqual(['5M', '6M']);
    expect(suitableTentSizes(10, 'party')).toEqual(['6M']);
  });

  it('suggests cold-night bed upgrade in Mar–Apr and Sep–Oct only', () => {
    expect(isColdNightSuggested('2027-03-15')).toBe(true);
    expect(isColdNightSuggested('2027-04-20')).toBe(true);
    expect(isColdNightSuggested('2027-07-10')).toBe(false);
    expect(isColdNightSuggested('2027-09-05')).toBe(true);
    expect(isColdNightSuggested('2027-10-12')).toBe(true);
  });
});

describe('nearest-base travel calculator', () => {
  it('picks Falkirk for Cobleland and Perthshire for Pitlochry, with 1-crew vs 2-crew rates', () => {
    const cobleland = calculateNearestBaseTravel('FK8 3UQ', 56.1716, -4.3797, { tentSize: '5M', tents: 1 });
    expect(cobleland.baseId).toBe('falkirk');
    expect(cobleland.crew).toBe(1);
    expect(cobleland.ratePerMile).toBe(0.85);
    expect(cobleland.displayLine).toContain('Falkirk base');
    expect(cobleland.minNights).toBe(2);

    const pitlochry = calculateNearestBaseTravel('PH16 5BL', 56.703, -3.733, { tentSize: '6M', tents: 1 });
    expect(pitlochry.baseId).toBe('perthshire');
    expect(pitlochry.crew).toBe(2);
    expect(pitlochry.ratePerMile).toBe(1.15);
    expect(pitlochry.displayLine).toContain('Perthshire base');
  });

  it('enforces 3-night minimum for 100+ mile single-tent camping bookings and party travel rules (<=25mi free, extra miles only, >=100mi on request)', () => {
    const far = calculateNearestBaseTravel('IV27 4PN', 58.568, -4.745, { tentSize: '5M', tents: 1, mode: 'camping' });
    expect(far.oneWayMiles).toBeGreaterThanOrEqual(100);
    expect(far.minNights).toBe(3);

    // Within 25 miles -> included (£0)
    const partyNear = calculateNearestBaseTravel('FK1 1AA', 56.0019, -3.7839, { tentSize: '5M', tents: 1, mode: 'party' });
    expect(partyNear.minNights).toBe(1);
    expect(partyNear.fee).toBe(0);
    expect(partyNear.islandOrRemote).toBe(false);
    expect(partyNear.displayLine).toContain('Included');

    // Beyond 25 miles (Cobleland is ~31mi one-way from Falkirk -> 6 extra miles * 4 legs = 24 extra miles)
    const partyMid = calculateNearestBaseTravel('FK8 3UQ', 56.1716, -4.3797, { tentSize: '5M', tents: 1, mode: 'party' });
    expect(partyMid.oneWayMiles).toBeGreaterThan(25);
    expect(partyMid.oneWayMiles).toBeLessThan(100);
    expect(partyMid.totalDrivenMiles).toBe((partyMid.oneWayMiles - 25) * 4);
    expect(partyMid.fee).toBe(Math.round(partyMid.totalDrivenMiles * 0.85));
    expect(partyMid.displayLine).toBe(`Travel: £${partyMid.fee} (${partyMid.totalDrivenMiles} extra miles at 85p a mile)`);

    // 2+ tents on a party uses 2-crew rate (£1.15/mi)
    const partyTwoTents = calculateNearestBaseTravel('FK8 3UQ', 56.1716, -4.3797, { tentSize: '5M', tents: 2, mode: 'party' });
    expect(partyTwoTents.crew).toBe(2);
    expect(partyTwoTents.ratePerMile).toBe(1.15);

    // 100+ miles on a party -> quote on request
    const partyFar = calculateNearestBaseTravel('IV27 4PN', 58.568, -4.745, { tentSize: '5M', tents: 1, mode: 'party' });
    expect(partyFar.islandOrRemote).toBe(true);
    expect(partyFar.displayLine).toContain('on request');
  });

  it('flags island postcodes as on request', () => {
    expect(isIslandOrRemotePostcode('HS1 2AA')).toBe(true);
    expect(isIslandOrRemotePostcode('IV51 9EE')).toBe(true);
    expect(isIslandOrRemotePostcode('FK8 3UQ')).toBe(false);
  });
});
