import type { APIContext } from 'astro';
import type { BookingRecord } from '../../src/lib/booking';
import type { OpsStore } from '../../src/lib/ops-types';
import * as allocations from '../../src/pages/api/v1/allocations';
import * as booking from '../../src/pages/api/v1/bookings/[id]';
import * as bookings from '../../src/pages/api/v1/bookings/index';
import * as customer from '../../src/pages/api/v1/customers/[id]';
import * as customerUpsert from '../../src/pages/api/v1/customers/upsert';
import * as enquiries from '../../src/pages/api/v1/enquiries/index';
import * as events from '../../src/pages/api/v1/events';
import * as featureRequestComments from '../../src/pages/api/v1/feature-requests/[id]/comments';
import * as featureRequests from '../../src/pages/api/v1/feature-requests/index';
import * as kit from '../../src/pages/api/v1/kit';
import * as notes from '../../src/pages/api/v1/notes';
import * as payments from '../../src/pages/api/v1/payments';
import * as whoami from '../../src/pages/api/v1/whoami';
import { env } from './cloudflare-workers';
import { FakeKV } from './fake-kv';

export const READ_KEY = 'read_test_key_0123456789abcdefghijklmnop';
export const WRITE_KEY = 'write_test_key_0123456789abcdefghijklmnop';

export const routes = {
  allocations,
  booking,
  bookings,
  customer,
  customerUpsert,
  enquiries,
  events,
  featureRequestComments,
  featureRequests,
  kit,
  notes,
  payments,
  whoami,
};
export type RouteModule = Record<string, unknown>;

export function makeGuestBooking(overrides: Partial<BookingRecord> = {}): BookingRecord {
  return {
    bookingRef: 'CC-GUEST1',
    createdAt: '2027-01-10T10:00:00.000Z',
    updatedAt: '2027-01-10T10:00:00.000Z',
    customerName: 'Gemma Guest',
    customerEmail: 'gemma@example.com',
    customerPhone: '07700900000',
    tentType: '5M Bell Tent',
    beddingTier: 'Cosy Sleep',
    fulfillment: 'deluxe',
    checkinDate: '2027-06-04',
    checkoutDate: '2027-06-06',
    nights: 2,
    guests: 2,
    guestCount: 2,
    campsiteLocation: 'Scoughall Farm',
    totalRentalPrice: 400,
    totalPaidToday: 100,
    depositAmount: 100,
    securityDeposit: 0,
    remainingBalance: 300,
    depositOnly: true,
    paymentPlan: 'deposit',
    addons: [],
    emails: {},
    status: 'confirmed',
    ...overrides,
  } as unknown as BookingRecord;
}

export function defaultGuestBookings(): BookingRecord[] {
  return [
    makeGuestBooking(),
    makeGuestBooking({
      bookingRef: 'CC-GUEST2',
      customerName: 'Paid Pat',
      customerEmail: 'pat@example.com',
      checkinDate: '2027-08-13',
      checkoutDate: '2027-08-15',
      totalPaidToday: 400,
      remainingBalance: 0,
      paymentPlan: undefined,
      stripePaymentIntentId: 'pi_test_123',
      updatedAt: '2027-02-01T09:00:00.000Z',
    }),
  ];
}

/** Fresh KV (Ops seeds itself on first read), the two test keys, and no rate limiters. */
export function resetEnv(options: { bookings?: BookingRecord[] } = {}): FakeKV {
  for (const key of Object.keys(env)) delete env[key];
  const kv = new FakeKV();
  env.COSY_DATA = kv;
  env.CLAUDE_API_KEYS_READ = `spare-read:${READ_KEY}`;
  env.CLAUDE_API_KEYS_WRITE = `trystan:${WRITE_KEY}`;
  kv.data.set('bookings-v1.json', JSON.stringify({ bookings: options.bookings ?? defaultGuestBookings() }));
  return kv;
}

export interface CallOptions {
  key?: string | null;
  body?: unknown;
  rawBody?: string;
  params?: Record<string, string>;
  headers?: Record<string, string>;
  ip?: string;
  /** Simulate a Service Binding call: the Cloudflare adapter's clientAddress getter throws. */
  serviceBinding?: boolean;
}

export interface CallResult {
  status: number;
  headers: Headers;
  body: any;
}

export async function call(route: RouteModule, method: string, path: string, options: CallOptions = {}): Promise<CallResult> {
  const url = new URL(path, 'https://cosycanvasco.com');
  const headers = new Headers(options.headers);
  const key = options.key === undefined ? WRITE_KEY : options.key;
  if (key) headers.set('Authorization', `Bearer ${key}`);
  let body: string | undefined;
  if (options.rawBody !== undefined) body = options.rawBody;
  else if (options.body !== undefined) {
    body = JSON.stringify(options.body);
    if (!headers.has('content-type')) headers.set('content-type', 'application/json');
  }
  const request = new Request(url, { method, headers, body });
  const handler = (route[method] ?? route.ALL) as (context: APIContext) => Promise<Response> | Response;
  const context = { request, url, params: options.params ?? {} } as Record<string, unknown>;
  Object.defineProperty(context, 'clientAddress', {
    get() {
      if (options.serviceBinding) throw new Error('ClientAddressNotAvailable');
      return options.ip ?? '203.0.113.9';
    },
  });
  const response = await handler(context as unknown as APIContext);
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
}

export const get = (route: RouteModule, path: string, options?: CallOptions) => call(route, 'GET', path, options);
export const post = (route: RouteModule, path: string, body: unknown, options?: CallOptions) => call(route, 'POST', path, { ...options, body });
export const patch = (route: RouteModule, path: string, body: unknown, options?: CallOptions) => call(route, 'PATCH', path, { ...options, body });

export async function opsStore(kv: FakeKV): Promise<OpsStore> {
  const { getOpsStore } = await import('../../src/lib/ops-store');
  void kv;
  return getOpsStore();
}

export function guestBookings(kv: FakeKV): BookingRecord[] {
  return kv.json<{ bookings: BookingRecord[] }>('bookings-v1.json')?.bookings ?? [];
}

export const OPS_COLLECTIONS = [
  'jobs',
  'clients',
  'rates',
  'quoteLines',
  'payments',
  'siteVisits',
  'inventory',
  'allocations',
  'assets',
  'kits',
  'scanEvents',
  'maintenanceLogs',
  'checklistTemplates',
  'tasks',
  'emailTemplates',
] as const;

/** Record counts per collection, plus guest bookings and their manual payments. */
export async function recordCounts(kv: FakeKV): Promise<Record<string, number>> {
  const store = await opsStore(kv);
  const counts: Record<string, number> = {};
  for (const collection of OPS_COLLECTIONS) counts[collection] = store[collection].length;
  const guests = guestBookings(kv);
  counts.guestBookings = guests.length;
  counts.guestManualPayments = guests.reduce((sum, entry) => sum + (entry.manualPayments?.length ?? 0), 0);
  return counts;
}

export const reason = 'Trystan asked on the phone';
