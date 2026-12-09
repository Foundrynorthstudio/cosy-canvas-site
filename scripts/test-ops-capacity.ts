import assert from 'node:assert/strict';
import type { BookingRecord } from '../src/lib/booking.ts';
import {
  demandByDay,
  demandSources,
  fleetNeededFromCapacity,
  jobAllocationSummary,
} from '../src/lib/ops-metrics.ts';
import { blankJob, blankQuoteLine } from '../src/lib/ops-schema.ts';
import { buildOpsSeed } from '../src/lib/ops-seed.ts';
import { COMMITTED_STAGES, LIVE_STAGES } from '../src/lib/ops-types.ts';

function makeBooking(overrides: Partial<BookingRecord>): BookingRecord {
  return {
    bookingRef: 'CC-TEST',
    createdAt: '2027-01-10T10:00:00Z',
    customerName: 'Test Guest',
    customerEmail: 'guest@example.com',
    customerPhone: '07700900000',
    tentType: '5M Bell Tent',
    beddingTier: 'Cosy Sleep',
    fulfillment: 'deluxe',
    checkinDate: '2027-05-28',
    checkoutDate: '2027-05-30',
    nights: 2,
    guestCount: 2,
    campsiteLocation: 'Scoughall Farm',
    totalRentalPrice: 375,
    totalPaidToday: 375,
    remainingBalance: 0,
    depositOnly: false,
    paymentPlan: 'full',
    addons: [],
    status: 'confirmed',
    ...overrides,
  } as BookingRecord;
}

const store = buildOpsSeed();
const item4m = store.inventory.find((i) => i.fleetKey === 'tents4')!;
const item5m = store.inventory.find((i) => i.fleetKey === 'tents5')!;
const item6m = store.inventory.find((i) => i.fleetKey === 'tents6')!;
assert.ok(item4m && item5m && item6m, 'Tent inventory items must exist');

// 1) Wedding with fewer bookings than allocated: Connie & Ben (22x4m, 6x5m, 2x6m = 30 allocated, 12 booked)
const connieJob = store.jobs.find((j) => j.id === 'job-connie-2027')!;
const connieBookings: BookingRecord[] = [
  ...Array.from({ length: 8 }, (_, idx) =>
    makeBooking({
      bookingRef: `CC-CON-4M-${idx + 1}`,
      tentType: '4M Bell Tent',
      eventSlug: 'connie-and-ben',
      checkinDate: '2027-05-28',
      checkoutDate: '2027-05-30',
    }),
  ),
  ...Array.from({ length: 4 }, (_, idx) =>
    makeBooking({
      bookingRef: `CC-CON-5M-${idx + 1}`,
      tentType: '5M Bell Tent',
      eventSlug: 'connie-and-ben',
      checkinDate: '2027-05-28',
      checkoutDate: '2027-05-30',
    }),
  ),
];

const connieSummary = jobAllocationSummary(store, connieJob, connieBookings, '2027-03-01');
assert.equal(connieSummary.allocatedTents, 30);
assert.equal(connieSummary.bookedTents, 12);
assert.equal(connieSummary.remainingTents, 18);
assert.equal(connieSummary.overBy, 0);
assert.equal(connieSummary.effectiveTents, 30);

const connieDays = demandByDay(
  demandSources(store, connieBookings, COMMITTED_STAGES, '2027-03-01'),
  '2027-05-28',
  '2027-05-29',
);
assert.equal(connieDays.get(item4m.id)?.get('2027-05-28'), 22, 'MAX(22, 8) = 22 not 30');
assert.equal(connieDays.get(item5m.id)?.get('2027-05-28'), 6, 'MAX(6, 4) = 6 not 10');
assert.equal(connieDays.get(item6m.id)?.get('2027-05-28'), 2, 'MAX(2, 0) = 2');

// 2) Bookings over the allocation + 4) Two jobs overlapping on the same night:
// Charlotte & Christopher (5x5m allocated, 7x5m booked) overlaps Thomas & Darcy (20x5m allocated) on 2027-07-24
const charlotteJob = store.jobs.find((j) => j.id === 'job-charlotte-2027')!;
const charlotteBookings: BookingRecord[] = Array.from({ length: 7 }, (_, idx) =>
  makeBooking({
    bookingRef: `CC-CHAR-${idx + 1}`,
    tentType: '5M Bell Tent',
    eventSlug: 'charlotte-and-christopher',
    checkinDate: '2027-07-23',
    checkoutDate: '2027-07-25',
  }),
);

const charlotteSummary = jobAllocationSummary(store, charlotteJob, charlotteBookings, '2027-06-01');
assert.equal(charlotteSummary.allocatedTents, 5);
assert.equal(charlotteSummary.bookedTents, 7);
assert.equal(charlotteSummary.remainingTents, 0);
assert.equal(charlotteSummary.overBy, 2, 'Should flag over allocation by 2');
assert.equal(charlotteSummary.effectiveTents, 7);

const julyOverlap = demandByDay(
  demandSources(store, charlotteBookings, COMMITTED_STAGES, '2027-06-01'),
  '2027-07-23',
  '2027-07-25',
);
// 2027-07-24 has Charlotte (MAX(5, 7) = 7) + Thomas & Darcy (20) = 27
assert.equal(julyOverlap.get(item5m.id)?.get('2027-07-24'), 27, 'Overlapping jobs sum: 7 + 20 = 27');

// 3) Released job: past releaseDate counts booked only; direct-invoiced Gravel North never releases
const releasedWedding = blankJob({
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
store.jobs.push(releasedWedding);
store.quoteLines.push(
  blankQuoteLine({
    id: 'ql-rel-5m',
    jobId: releasedWedding.id,
    rateId: 'rate-5m-wedding-3n',
    tents: 15,
  }),
);

const releasedBookings: BookingRecord[] = Array.from({ length: 6 }, (_, idx) =>
  makeBooking({
    bookingRef: `CC-REL-${idx + 1}`,
    tentType: '5M Bell Tent',
    eventSlug: 'released-wedding',
    checkinDate: '2027-06-12',
    checkoutDate: '2027-06-14',
  }),
);

const afterRelease = jobAllocationSummary(store, releasedWedding, releasedBookings, '2027-05-10');
assert.equal(afterRelease.released, true);
assert.equal(afterRelease.allocatedTents, 15);
assert.equal(afterRelease.bookedTents, 6);
assert.equal(afterRelease.remainingTents, 0);
assert.equal(afterRelease.effectiveTents, 6);

const juneAfterRelease = demandByDay(
  demandSources(store, releasedBookings, COMMITTED_STAGES, '2027-05-10'),
  '2027-06-12',
  '2027-06-13',
);
assert.equal(juneAfterRelease.get(item5m.id)?.get('2027-06-12'), 6, 'Released job counts booked only (6, not 15)');

// Direct-invoiced Gravel North does not release even if releaseDate is set in the past
const gravelJob = store.jobs.find((j) => j.id === 'job-gravel-north-2027')!;
gravelJob.releaseDate = '2027-01-01';
const gravelSummary = jobAllocationSummary(store, gravelJob, [], '2027-06-01');
assert.equal(gravelSummary.canRelease, false);
assert.equal(gravelSummary.released, false);
assert.equal(gravelSummary.effectiveTents, 50);

// Rat Race 20-tent cap + 3 paid stays = 20 (not 23)
const ratRaceJob = store.jobs.find((j) => j.id === 'job-ratrace-2027')!;
const ratRaceBookings: BookingRecord[] = Array.from({ length: 3 }, (_, idx) =>
  makeBooking({
    bookingRef: `CC-RR-${idx + 1}`,
    tentType: '5M Bell Tent',
    eventSlug: ratRaceJob.eventSlug,
    checkinDate: '2027-09-11',
    checkoutDate: '2027-09-12',
  }),
);
const rrDays = demandByDay(
  demandSources(store, ratRaceBookings, LIVE_STAGES, '2027-06-01'),
  '2027-09-11',
  '2027-09-11',
);
assert.equal(rrDays.get(item5m.id)?.get('2027-09-11'), 20, 'Rat Race holds MAX(20, 3) = 20');

// Bookings Fleet needed agrees with Capacity
const fleet = fleetNeededFromCapacity(store, [...connieBookings, ...charlotteBookings, ...ratRaceBookings], '2027-01-01', 400);
assert.equal(fleet.get('tents5')?.peak, 50, 'Peak 5m matches Gravel North 50');

console.log('ALL OPS CAPACITY TESTS PASSED');
