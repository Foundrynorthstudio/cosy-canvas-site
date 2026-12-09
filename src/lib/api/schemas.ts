import { z } from 'zod';
import {
  FEATURE_REQUEST_AREAS,
  FEATURE_REQUEST_KINDS,
  FEATURE_REQUEST_PRIORITIES,
  FEATURE_REQUEST_STATUSES,
} from '../feature-request-store';
import { JOB_STAGES, JOB_TYPES } from '../ops-types';

const isoDate = z.iso.date({ error: 'Use an ISO 8601 date (YYYY-MM-DD).' });
const isoDateOrDateTime = z.union([z.iso.date(), z.iso.datetime({ offset: true })], {
  error: 'Use an ISO 8601 date or date-time.',
});
const commaList = (allowed: readonly string[]) =>
  z
    .string()
    .transform((value) => value.split(',').map((entry) => entry.trim()).filter(Boolean))
    .refine((list) => list.every((entry) => allowed.includes(entry)), {
      error: `Allowed values: ${allowed.join(', ')}.`,
    });

export const reason = z
  .string({ error: 'Give a short reason for this change.' })
  .trim()
  .min(3, 'Give a short reason for this change.')
  .max(300);

const shortText = (max = 200) => z.string().trim().max(max);
const email = z.string().trim().toLowerCase().max(200).email();
const phone = z.string().trim().max(40).regex(/^[+\d ()-]*$/, 'Phone may only contain digits, spaces, +, - and brackets.');
const id = z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/, 'Invalid id.');

export const JOB_TYPE_IDS = JOB_TYPES.map((type) => type.id) as [string, ...string[]];
export const JOB_STAGE_IDS = JOB_STAGES.map((stage) => stage.id) as [string, ...string[]];
export const GUEST_STATUSES = ['confirmed', 'balance_due', 'paid_in_full', 'cancelled', 'refunded'] as const;
export const BOOKING_TYPES = [...JOB_TYPE_IDS] as const;

const pagination = {
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().max(40).optional(),
};
const dateRange = {
  from: isoDate.optional(),
  to: isoDate.optional(),
  updated_since: isoDateOrDateTime.optional(),
};

export const bookingsQuery = z.strictObject({
  status: commaList([...JOB_STAGE_IDS, ...GUEST_STATUSES]).optional(),
  type: commaList(BOOKING_TYPES).optional(),
  kind: z.enum(['guest', 'job']).optional(),
  ...dateRange,
  ...pagination,
});
export type BookingsQuery = z.infer<typeof bookingsQuery>;

export const enquiriesQuery = z.strictObject({
  status: commaList(['enquiry', 'quote', 'agreement_sent']).optional(),
  type: commaList(JOB_TYPE_IDS).optional(),
  ...dateRange,
  ...pagination,
});
export type EnquiriesQuery = z.infer<typeof enquiriesQuery>;

export const kitQuery = z.strictObject({
  from: isoDate.optional(),
  to: isoDate.optional(),
  category: shortText(60).optional(),
  location: shortText(60).optional(),
  booking_id: id.optional(),
  provisional: z.enum(['true', 'false']).optional(),
  ...pagination,
});
export type KitQuery = z.infer<typeof kitQuery>;

export const PAYMENT_STATUSES = ['paid', 'overdue', 'due_soon', 'sent', 'draft', 'refunded'] as const;
export const paymentsQuery = z.strictObject({
  status: commaList(PAYMENT_STATUSES).optional(),
  booking_id: z.string().trim().max(80).optional(),
  source: z.enum(['ops', 'guest_stripe', 'guest_manual']).optional(),
  ...dateRange,
  ...pagination,
});
export type PaymentsQuery = z.infer<typeof paymentsQuery>;

export const eventsQuery = z.strictObject({
  status: commaList(JOB_STAGE_IDS).optional(),
  type: commaList(JOB_TYPE_IDS).optional(),
  ...dateRange,
  ...pagination,
});
export type EventsQuery = z.infer<typeof eventsQuery>;

// ---------- writes ----------

export const createEnquiryBody = z
  .strictObject({
    customer: z.strictObject({
      name: shortText(120).min(1),
      email: email.optional(),
      phone: phone.optional(),
      organisation: shortText(120).optional(),
    }),
    type: z.enum(JOB_TYPE_IDS),
    title: shortText(160).optional(),
    start_date: isoDate.optional(),
    end_date: isoDate.optional(),
    guests: z.number().int().min(0).max(5000).optional(),
    tents_estimate: z.number().int().min(0).max(500).optional(),
    venue: shortText(200).optional(),
    postcode: shortText(12).optional(),
    source: shortText(40).default('email'),
    source_email_url: z.url().max(1000).optional(),
    notes: z.string().trim().max(5000).optional(),
    reason,
  })
  .refine((body) => !body.start_date || !body.end_date || body.end_date >= body.start_date, {
    error: 'end_date must be on or after start_date.',
    path: ['end_date'],
  });
export type CreateEnquiryBody = z.infer<typeof createEnquiryBody>;

export const updateBookingBody = z
  .strictObject({
    status: z.enum([...JOB_STAGE_IDS, 'cancelled', 'active']).optional(),
    start_date: isoDate.optional(),
    end_date: isoDate.optional(),
    setup_date: isoDate.optional(),
    takedown_date: isoDate.optional(),
    guests: z.number().int().min(0).max(5000).optional(),
    tents_estimate: z.number().int().min(0).max(500).optional(),
    site: z
      .strictObject({
        venue: shortText(200).optional(),
        postcode: shortText(12).optional(),
        what3words: shortText(80).optional(),
        campsite_location: shortText(200).optional(),
        pitch_detail: z.string().trim().max(2000).optional(),
        access_notes: z.string().trim().max(2000).optional(),
      })
      .optional(),
    agreement_signed: z.boolean().optional(),
    agreement_signed_at: isoDate.optional(),
    next_step: shortText(300).optional(),
    reason,
  })
  .refine((body) => Object.keys(body).some((key) => key !== 'reason'), { error: 'Nothing to update.' })
  .refine((body) => !body.start_date || !body.end_date || body.end_date >= body.start_date, {
    error: 'end_date must be on or after start_date.',
    path: ['end_date'],
  });
export type UpdateBookingBody = z.infer<typeof updateBookingBody>;

export const addNoteBody = z.strictObject({
  target: z.strictObject({
    kind: z.enum(['booking', 'enquiry', 'customer']),
    id: z.string().trim().min(1).max(200),
  }),
  text: z.string().trim().min(1).max(2000),
  reason,
});
export type AddNoteBody = z.infer<typeof addNoteBody>;

export const upsertCustomerBody = z.strictObject({
  email,
  name: shortText(120).min(1).optional(),
  phone: phone.optional(),
  organisation: shortText(120).optional(),
  source: shortText(40).optional(),
  reason,
});
export type UpsertCustomerBody = z.infer<typeof upsertCustomerBody>;

export const allocateKitBody = z.strictObject({
  booking_id: id,
  item_id: id,
  qty: z.number().int().min(1).max(500),
  notes: shortText(300).optional(),
  reason,
});
export type AllocateKitBody = z.infer<typeof allocateKitBody>;

export const MANUAL_PAYMENT_METHODS = ['revolut', 'bank_transfer', 'cash', 'other'] as const;
export const recordPaymentBody = z.strictObject({
  booking_id: z.string().trim().min(1).max(80),
  amount: z
    .number()
    .positive()
    .max(100000)
    .refine((value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6, { error: 'Amount has more than 2 decimal places.' }),
  method: z.enum(MANUAL_PAYMENT_METHODS),
  paid_date: isoDate.optional(),
  type: z.enum(['deposit', 'balance', 'extra', 'damage_deposit']).optional(),
  reference: shortText(120).optional(),
  note: shortText(500).optional(),
  reason,
});
export type RecordPaymentBody = z.infer<typeof recordPaymentBody>;

// ---------- feature requests (site ideas for the team; status is changed in the Studio only) ----------

export const featureRequestId = z.string().trim().regex(/^FR-\d{4,6}$/, 'Feature request ids look like FR-0001.');

export const featureRequestsQuery = z.strictObject({
  status: commaList(FEATURE_REQUEST_STATUSES).optional(),
  area: commaList(FEATURE_REQUEST_AREAS).optional(),
  q: shortText(100).optional(),
  ...pagination,
});
export type FeatureRequestsQuery = z.infer<typeof featureRequestsQuery>;

export const createFeatureRequestBody = z.strictObject({
  title: shortText(120).min(3),
  problem: z.string().trim().min(3).max(2000),
  proposal: z.string().trim().min(3).max(4000),
  area: z.enum(FEATURE_REQUEST_AREAS),
  kind: z.enum(FEATURE_REQUEST_KINDS).default('feature'),
  priority: z.enum(FEATURE_REQUEST_PRIORITIES).default('nice_to_have'),
  reason,
});
export type CreateFeatureRequestBody = z.infer<typeof createFeatureRequestBody>;

export const featureRequestCommentBody = z.strictObject({
  text: z.string().trim().min(1).max(2000),
  reason,
});
export type FeatureRequestCommentBody = z.infer<typeof featureRequestCommentBody>;
