import { describe, expect, it } from 'vitest';
import type { BookingRecord } from '../src/lib/booking';
import {
  buildOpsCalendar,
  buildWeekCalendar,
  buildYearMatrixCalendar,
  mondayOfIso,
  parseCalendarQuery,
} from '../src/lib/booking-ops-calendar';
import type { OpsStore } from '../src/lib/ops-types';

function makeBooking(overrides: Partial<BookingRecord> = {}): BookingRecord {
  return {
    bookingRef: 'CC-2027-001',
    createdAt: '2026-12-01T10:00:00Z',
    customerName: 'Fiona MacLeod',
    customerEmail: 'fiona@example.com',
    customerPhone: '07700900123',
    customerAddress: 'Edinburgh',
    campsiteLocation: 'Loch Morlich',
    checkinDate: '2027-07-10',
    checkoutDate: '2027-07-13',
    nights: 3,
    guests: 4,
    tentType: '5M Bell Tent',
    beddingTier: 'Cosy',
    fulfillment: 'Delivery & pitching',
    addons: [],
    totalRentalPrice: 450,
    totalPaidToday: 150,
    remainingBalance: 300,
    securityDeposit: 150,
    paymentPlan: 'deposit',
    balanceDueDate: '2027-06-10',
    stripeSessionId: 'cs_test_1',
    specialRequests: '',
    internalNotes: '',
    ...overrides,
  };
}

function makeOpsStore(): OpsStore {
  return {
    version: 1,
    seededAt: '2026-12-01T00:00:00Z',
    nextInvoiceNumber: 1001,
    clients: [
      {
        id: 'client-1',
        name: 'Greg Highland',
        organisation: 'Gravel North',
        email: 'greg@example.com',
        phone: '',
        source: 'Referral',
        notes: '',
        createdAt: '',
        updatedAt: '',
      },
    ],
    jobs: [
      {
        id: 'job-gravel',
        title: '2027-07 Gravel North',
        clientId: 'client-1',
        type: 'event',
        stage: 'confirmed',
        setupDate: '2027-07-11',
        arrivalDate: '2027-07-12',
        departureDate: '2027-07-14',
        venue: 'Aviemore',
        guests: 100,
        tentsEstimate: 20,
        siteVisitNeeded: false,
        siteVisitDate: '',
        agreementSigned: true,
        nextStepNote: '',
        notes: '',
        commissionPct: 0,
        distanceMiles: 0,
        createdAt: '',
        updatedAt: '',
        activity: [],
      },
      {
        id: 'job-cross-month',
        title: '2027-07 Cross Month Wedding',
        clientId: 'client-1',
        type: 'wedding',
        stage: 'agreement_sent',
        setupDate: '',
        arrivalDate: '2027-07-30',
        departureDate: '2027-08-02',
        venue: 'Perthshire',
        guests: 40,
        tentsEstimate: 10,
        siteVisitNeeded: true,
        siteVisitDate: '',
        agreementSigned: false,
        nextStepNote: '',
        notes: '',
        commissionPct: 0,
        distanceMiles: 0,
        createdAt: '',
        updatedAt: '',
        activity: [],
      },
      {
        id: 'job-lost',
        title: '2027-07 Lost Enquiry',
        clientId: 'client-1',
        type: 'party',
        stage: 'lost',
        setupDate: '',
        arrivalDate: '2027-07-15',
        departureDate: '2027-07-17',
        venue: 'Fife',
        guests: 10,
        tentsEstimate: 3,
        siteVisitNeeded: false,
        siteVisitDate: '',
        agreementSigned: false,
        nextStepNote: '',
        notes: '',
        commissionPct: 0,
        distanceMiles: 0,
        createdAt: '',
        updatedAt: '',
        activity: [],
      },
    ],
    quoteLines: [],
    rates: [],
    payments: [],
    kit: [],
    packSheets: [],
    packItems: [],
    siteVisits: [],
    tasks: [],
    emailTemplates: [],
    taskTemplates: [],
    siteNotes: [],
    checklists: [],
    suppliers: [],
  } as unknown as OpsStore;
}

describe('booking-ops-calendar Year / Month / Week views', () => {
  it('defaults parseCalendarQuery to year view and honors explicit view params', () => {
    const fallback = new Date(2026, 11, 11);
    const def = parseCalendarQuery(new URLSearchParams(), fallback);
    expect(def.view).toBe('year');
    expect(def.year).toBe(2026);

    const explicitMonth = parseCalendarQuery(new URLSearchParams('view=month&month=2027-07'), fallback);
    expect(explicitMonth.view).toBe('month');
    expect(explicitMonth.year).toBe(2027);
    expect(explicitMonth.month).toBe(7);

    const legacyMonth = parseCalendarQuery(new URLSearchParams('month=2027-09'), fallback);
    expect(legacyMonth.view).toBe('month');
    expect(legacyMonth.month).toBe(9);

    const week = parseCalendarQuery(new URLSearchParams('view=week&week=2027-07-14'), fallback);
    expect(week.view).toBe('week');
    expect(week.weekIso).toBe('2027-07-12'); // Monday of that week
  });

  it('builds a 12-month horizontal matrix with lane packing, cross-month clipping, and lost job exclusion', () => {
    const bookings = [makeBooking()];
    const store = makeOpsStore();
    const matrix = buildYearMatrixCalendar(bookings, store, 2027, '2027-07-12');

    expect(matrix.months).toHaveLength(12);
    expect(matrix.totalStays).toBe(1);
    expect(matrix.totalJobs).toBe(2); // excludes job-lost

    const july = matrix.months[6];
    expect(july.short).toBe('Jul');
    expect(july.daysInMonth).toBe(31);
    expect(july.bars).toHaveLength(3); // Fiona stay (10-12), Gravel North (11-14), Cross-Month (30-31)
    expect(july.laneCount).toBe(2); // Fiona & Gravel overlap -> 2 lanes

    const fionaBar = july.bars.find((b) => b.kind === 'stay');
    const gravelBar = july.bars.find((b) => b.refOrId === 'job-gravel');
    const crossJul = july.bars.find((b) => b.refOrId === 'job-cross-month');
    expect(fionaBar?.lane).not.toBe(gravelBar?.lane);
    expect(crossJul?.startDay).toBe(30);
    expect(crossJul?.endDay).toBe(31);
    expect(crossJul?.continuesRight).toBe(true);
    expect(crossJul?.continuesLeft).toBe(false);

    const aug = matrix.months[7];
    const crossAug = aug.bars.find((b) => b.refOrId === 'job-cross-month');
    expect(crossAug?.startDay).toBe(1);
    expect(crossAug?.endDay).toBe(2);
    expect(crossAug?.continuesLeft).toBe(true);
    expect(crossAug?.continuesRight).toBe(false);

    // Peak tents on July 11-12: 1 (5M) + 20 (Gravel North) = 21
    expect(july.peakTents).toBe(21);
    expect(matrix.peakTents).toBe(21);
  });

  it('builds a Monday-Sunday Week dispatch calendar with Stay and Ops Job day roles', () => {
    const bookings = [makeBooking({ checkinDate: '2027-07-12', checkoutDate: '2027-07-14' })];
    const store = makeOpsStore();
    expect(mondayOfIso('2027-07-14')).toBe('2027-07-12');

    const week = buildWeekCalendar(bookings, store, '2027-07-14', '2027-07-12');
    expect(week.startIso).toBe('2027-07-12');
    expect(week.endIso).toBe('2027-07-18');
    expect(week.days).toHaveLength(7);
    expect(week.stayCount).toBe(1);
    expect(week.jobCount).toBe(1);

    const mon = week.days[0];
    expect(mon.stays[0]?.role).toBe('Check-in');
    expect(mon.jobs[0]?.role).toBe('Arrival');
    expect(mon.totalTents).toBe(21);

    const wed = week.days[2];
    expect(wed.stays[0]?.role).toBe('Check-out');
    expect(wed.jobs[0]?.role).toBe('Strike');
  });

  it('includes Ops Job chips in Month view when opsStore is passed', () => {
    const bookings = [makeBooking()];
    const store = makeOpsStore();
    const cal = buildOpsCalendar(bookings, 2027, 7, store);
    expect(cal.jobCount).toBe(2);
    const jul12 = cal.days.find((d) => d.iso === '2027-07-12');
    expect(jul12?.jobs?.some((j) => j.id === 'job-gravel')).toBe(true);
    expect(jul12?.weekIso).toBe('2027-07-12');
  });
});
