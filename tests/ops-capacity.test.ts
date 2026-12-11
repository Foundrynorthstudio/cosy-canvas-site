import { describe, expect, it } from 'vitest';
import type { BookingRecord } from '../src/lib/booking';
import { capacityMonth, capacityYear, demandByDay, demandSources, fleetNeededFromCapacity, jobAllocationSummary } from '../src/lib/ops-metrics';
import { blankJob, blankQuoteLine } from '../src/lib/ops-schema';
import { buildOpsSeed } from '../src/lib/ops-seed';
import { COMMITTED_STAGES, LIVE_STAGES } from '../src/lib/ops-types';
import { makeGuestBooking } from './helpers/harness';

const tents = (prefix: string, count: number, overrides: Partial<BookingRecord>) =>
  Array.from({ length: count }, (_, idx) => makeGuestBooking({ bookingRef: `${prefix}-${idx + 1}`, ...overrides }));

describe('Ops capacity', () => {
  const store = buildOpsSeed();
  const item4m = store.inventory.find((i) => i.fleetKey === 'tents4')!;
  const item5m = store.inventory.find((i) => i.fleetKey === 'tents5')!;
  const item6m = store.inventory.find((i) => i.fleetKey === 'tents6')!;

  const connieBookings = [
    ...tents('CC-CON-4M', 8, { tentType: '4M Bell Tent', eventSlug: 'connie-and-ben', checkinDate: '2027-05-28', checkoutDate: '2027-05-30' }),
    ...tents('CC-CON-5M', 4, { tentType: '5M Bell Tent', eventSlug: 'connie-and-ben', checkinDate: '2027-05-28', checkoutDate: '2027-05-30' }),
  ];
  const charlotteBookings = tents('CC-CHAR', 7, {
    tentType: '5M Bell Tent',
    eventSlug: 'charlotte-and-christopher',
    checkinDate: '2027-07-23',
    checkoutDate: '2027-07-25',
  });

  it('has tent inventory for every size', () => {
    expect(item4m && item5m && item6m).toBeTruthy();
  });

  it('a wedding with fewer bookings than allocated holds its allocation', () => {
    const connieJob = store.jobs.find((j) => j.id === 'job-connie-2027')!;
    const summary = jobAllocationSummary(store, connieJob, connieBookings, '2027-03-01');
    expect(summary).toMatchObject({ allocatedTents: 30, bookedTents: 12, remainingTents: 18, overBy: 0, effectiveTents: 30 });

    const days = demandByDay(demandSources(store, connieBookings, COMMITTED_STAGES, '2027-03-01'), '2027-05-28', '2027-05-29');
    expect(days.get(item4m.id)?.get('2027-05-28')).toBe(22);
    expect(days.get(item5m.id)?.get('2027-05-28')).toBe(6);
    expect(days.get(item6m.id)?.get('2027-05-28')).toBe(2);
  });

  it('bookings over the allocation are flagged, and overlapping jobs add up', () => {
    const charlotteJob = store.jobs.find((j) => j.id === 'job-charlotte-2027')!;
    const summary = jobAllocationSummary(store, charlotteJob, charlotteBookings, '2027-06-01');
    expect(summary).toMatchObject({ allocatedTents: 5, bookedTents: 7, remainingTents: 0, overBy: 2, effectiveTents: 7 });

    const july = demandByDay(demandSources(store, charlotteBookings, COMMITTED_STAGES, '2027-06-01'), '2027-07-23', '2027-07-25');
    expect(july.get(item5m.id)?.get('2027-07-24')).toBe(27);
  });

  it('a released job counts booked tents only', () => {
    const released = blankJob({
      id: 'job-released-test',
      title: 'Released Wedding Test',
      type: 'wedding',
      stage: 'confirmed',
      setupDate: '2027-06-11',
      arrivalDate: '2027-06-12',
      departureDate: '2027-06-14',
      eventSlug: 'released-wedding',
      releaseDate: '2027-05-01',
    });
    store.jobs.push(released);
    store.quoteLines.push(blankQuoteLine({ id: 'ql-rel-5m', jobId: released.id, rateId: 'rate-5m-wedding-3n', tents: 15 }));
    const bookings = tents('CC-REL', 6, { tentType: '5M Bell Tent', eventSlug: 'released-wedding', checkinDate: '2027-06-12', checkoutDate: '2027-06-14' });

    expect(jobAllocationSummary(store, released, bookings, '2027-05-10')).toMatchObject({
      released: true,
      allocatedTents: 15,
      bookedTents: 6,
      remainingTents: 0,
      effectiveTents: 6,
    });
    const june = demandByDay(demandSources(store, bookings, COMMITTED_STAGES, '2027-05-10'), '2027-06-12', '2027-06-13');
    expect(june.get(item5m.id)?.get('2027-06-12')).toBe(6);
  });

  it('a direct-invoiced job never releases', () => {
    const gravel = store.jobs.find((j) => j.id === 'job-gravel-north-2027')!;
    gravel.releaseDate = '2027-01-01';
    expect(jobAllocationSummary(store, gravel, [], '2027-06-01')).toMatchObject({ canRelease: false, released: false, effectiveTents: 50 });
  });

  it('Rat Race holds its cap rather than adding paid stays on top', () => {
    const ratRace = store.jobs.find((j) => j.id === 'job-ratrace-2027')!;
    const bookings = tents('CC-RR', 3, { tentType: '5M Bell Tent', eventSlug: ratRace.eventSlug, checkinDate: '2027-09-11', checkoutDate: '2027-09-12' });
    const days = demandByDay(demandSources(store, bookings, LIVE_STAGES, '2027-06-01'), '2027-09-11', '2027-09-11');
    expect(days.get(item5m.id)?.get('2027-09-11')).toBe(20);
  });

  it('Bookings fleet needed agrees with Capacity', () => {
    const ratRace = store.jobs.find((j) => j.id === 'job-ratrace-2027')!;
    const rr = tents('CC-RR', 3, { tentType: '5M Bell Tent', eventSlug: ratRace.eventSlug, checkinDate: '2027-09-11', checkoutDate: '2027-09-12' });
    const fleet = fleetNeededFromCapacity(store, [...connieBookings, ...charlotteBookings, ...rr], '2027-01-01', 400);
    expect(fleet.get('tents5')?.peak).toBe(50);
  });

  it('capacityYear aggregates 12 months with parity against capacityMonth and detects shortages', () => {
    const freshStore = buildOpsSeed();
    const inv5m = freshStore.inventory.find((i) => i.fleetKey === 'tents5')!;
    inv5m.ownedQty = 35; // below Gravel North 50-tent peak in Sep 2027

    const yearData = capacityYear(freshStore, [...connieBookings, ...charlotteBookings], 2027, '2027-03-01');
    expect(yearData.year).toBe(2027);
    expect(yearData.months).toHaveLength(12);

    const allTents = yearData.series.find((s) => s.id === 'all_tents')!;
    const allGear = yearData.series.find((s) => s.id === 'all_gear')!;
    const s5m = yearData.series.find((s) => s.id === inv5m.id)!;

    // Parity with capacityMonth on May 28 (Connie & Ben: 22x 4M + 6x 5M + 2x 6M = 30 tents)
    const mayMonth = capacityMonth(freshStore, [...connieBookings, ...charlotteBookings], 2027, 5);
    const may28Idx = mayMonth.days.indexOf('2027-05-28');
    const may28MonthTents = mayMonth.rows
      .filter((r) => ['tents4', 'tents5', 'tents6'].includes(r.item.fleetKey || ''))
      .reduce((sum, r) => sum + r.committed[may28Idx] + r.pencilled[may28Idx], 0);
    expect(allTents.days['2027-05-28'].c + allTents.days['2027-05-28'].p).toBe(may28MonthTents);
    expect(may28MonthTents).toBe(30);

    // All gear includes beds/linen/pillows on top of tents
    expect(allGear.days['2027-05-28'].c + allGear.days['2027-05-28'].p).toBeGreaterThan(may28MonthTents);

    // Peak and shortage detection for 5M tent (owned 35 vs Gravel North 50 in Sep 2027)
    expect(s5m.peak).toBe(50);
    expect(s5m.busiestMonth).toBe(9);
    expect(s5m.shortageDays).toBeGreaterThan(0);

    // Day details expose drivers for clickable tile Floating Inspector
    const may28Detail = yearData.dayDetails['2027-05-28'];
    expect(may28Detail).toBeTruthy();
    expect(may28Detail.sources.some((src) => src.label.includes('Connie'))).toBe(true);
  });
});
