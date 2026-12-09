import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { ApiOutcome, ApiScope, CosyApi } from './api';

/** Mirrors src/lib/api/schemas.ts; test/mcp-tools.test.ts fails if they drift apart. */
export const JOB_STAGE_IDS = ['enquiry', 'quote', 'agreement_sent', 'confirmed', 'closed', 'lost'] as const;
export const JOB_TYPE_IDS = ['wedding', 'event', 'festival', 'corporate', 'private_party', 'kids_party', 'camping'] as const;
export const GUEST_STATUSES = ['confirmed', 'balance_due', 'paid_in_full', 'cancelled', 'refunded'] as const;
export const ENQUIRY_STATUSES = ['enquiry', 'quote', 'agreement_sent'] as const;
export const PAYMENT_STATUSES = ['paid', 'overdue', 'due_soon', 'sent', 'draft', 'refunded'] as const;
export const MANUAL_PAYMENT_METHODS = ['revolut', 'bank_transfer', 'cash', 'other'] as const;
export const FEATURE_REQUEST_AREAS = ['website', 'bookings', 'studio', 'ops', 'payments', 'kit', 'emails', 'other'] as const;
export const FEATURE_REQUEST_KINDS = ['feature', 'improvement', 'bug', 'content'] as const;
export const FEATURE_REQUEST_PRIORITIES = ['nice_to_have', 'important', 'urgent'] as const;
export const FEATURE_REQUEST_STATUSES = ['new', 'triaged', 'planned', 'in_progress', 'done', 'declined'] as const;

const isoDate = z.iso.date().describe('ISO 8601 date, YYYY-MM-DD');
const updatedSince = z
  .union([z.iso.date(), z.iso.datetime({ offset: true })])
  .describe('Only records changed on or after this ISO 8601 date or date-time');
const limit = z.number().int().min(1).max(100).describe('Page size, 1-100 (default 50)');
const cursor = z.string().max(40).describe('next_cursor from the previous page');
const bookingId = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .describe('Booking id: a Studio job id (job_…/job-…) or a guest booking reference');
const reason = z
  .string()
  .trim()
  .min(3)
  .max(300)
  .describe('Short reason for the change. Shown in the Studio audit log next to the change.');
const text = (max: number) => z.string().trim().max(max);

export const WRITE_PREFIX = 'MAKES CHANGES:';
const WRITE_FOOTER =
  ' Never sends emails, SMS or notifications and never touches Stripe. Every change is recorded in the Studio audit log with your reason and can be reverted there.';

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  scope: ApiScope;
  inputSchema: z.ZodObject;
  call: (api: CosyApi, input: Record<string, unknown>) => Promise<ApiOutcome>;
}

function withoutKeys<T extends Record<string, unknown>>(input: T, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([key]) => !keys.includes(key)));
}

export const TOOLS: ToolDef[] = [
  {
    name: 'list_bookings',
    title: 'List bookings',
    description:
      'List confirmed bookings: Studio jobs (weddings, events, festivals…) at confirmed/closed and guest campsite bookings. Filter by status, type, date range (bookings overlapping from–to) or updated_since. Lost/cancelled jobs are only included when you ask for status lost or cancelled. Paginated: pass next_cursor back as cursor.',
    scope: 'read',
    inputSchema: z.strictObject({
      status: z.array(z.enum([...JOB_STAGE_IDS, ...GUEST_STATUSES])).optional(),
      type: z.array(z.enum(JOB_TYPE_IDS)).optional(),
      kind: z.enum(['guest', 'job']).optional().describe('guest = campsite/Stripe bookings, job = Studio jobs'),
      from: isoDate.optional(),
      to: isoDate.optional(),
      updated_since: updatedSince.optional(),
      limit: limit.optional(),
      cursor: cursor.optional(),
    }),
    call: (api, input) => api.get('/api/v1/bookings', input as Record<string, string>),
  },
  {
    name: 'get_booking',
    title: 'Get booking',
    description:
      'Get one booking or enquiry by id with its customer (name, email, phone), dates, site details, numbers, agreement, next step, money summary and kit allocations.',
    scope: 'read',
    inputSchema: z.strictObject({ id: bookingId }),
    call: (api, input) => api.get(`/api/v1/bookings/${encodeURIComponent(String(input.id))}`),
  },
  {
    name: 'list_enquiries',
    title: 'List enquiries',
    description:
      'List open enquiries: Studio jobs at enquiry, quote or agreement_sent. Filter by status, type, date range or updated_since. Paginated.',
    scope: 'read',
    inputSchema: z.strictObject({
      status: z.array(z.enum(ENQUIRY_STATUSES)).optional(),
      type: z.array(z.enum(JOB_TYPE_IDS)).optional(),
      from: isoDate.optional(),
      to: isoDate.optional(),
      updated_since: updatedSince.optional(),
      limit: limit.optional(),
      cursor: cursor.optional(),
    }),
    call: (api, input) => api.get('/api/v1/enquiries', input as Record<string, string>),
  },
  {
    name: 'kit_availability',
    title: 'Kit availability',
    description:
      'Kit inventory with stock, current allocations and, when from/to are given, the peak quantity committed on any day in that window so you can see what is free. Filter by category or location, or pass booking_id to list one booking’s allocations (provisional=true for only provisional ones).',
    scope: 'read',
    inputSchema: z.strictObject({
      from: isoDate.optional(),
      to: isoDate.optional(),
      category: text(60).optional(),
      location: text(60).optional(),
      booking_id: bookingId.optional(),
      provisional: z.boolean().optional(),
      limit: limit.optional(),
      cursor: cursor.optional(),
    }),
    call: (api, input) => api.get('/api/v1/kit', input as Record<string, string>),
  },
  {
    name: 'list_payments',
    title: 'List payments',
    description:
      'List payments for Studio jobs and guest bookings: amount, type, due/paid dates, status and method. Never includes card details. Filter by status, booking_id, source, date range or updated_since. Paginated.',
    scope: 'read',
    inputSchema: z.strictObject({
      status: z.array(z.enum(PAYMENT_STATUSES)).optional(),
      booking_id: bookingId.optional(),
      source: z.enum(['ops', 'guest_stripe', 'guest_manual']).optional(),
      from: isoDate.optional(),
      to: isoDate.optional(),
      updated_since: updatedSince.optional(),
      limit: limit.optional(),
      cursor: cursor.optional(),
    }),
    call: (api, input) => api.get('/api/v1/payments', input as Record<string, string>),
  },
  {
    name: 'event_capacity',
    title: 'Event capacity',
    description:
      'Events and weddings with tents booked against capacity (by tent size) so you can see how full each one is. Filter by status, type, date range or updated_since. Paginated.',
    scope: 'read',
    inputSchema: z.strictObject({
      status: z.array(z.enum(JOB_STAGE_IDS)).optional(),
      type: z.array(z.enum(JOB_TYPE_IDS)).optional(),
      from: isoDate.optional(),
      to: isoDate.optional(),
      updated_since: updatedSince.optional(),
      limit: limit.optional(),
      cursor: cursor.optional(),
    }),
    call: (api, input) => api.get('/api/v1/events', input as Record<string, string>),
  },
  {
    name: 'list_feature_requests',
    title: 'List feature requests',
    description:
      'List ideas and fixes for the Cosy Canvas website and Studio that have been sent to the team, newest first, with their status (new, triaged, planned, in_progress, done, declined), comments and status history. Search with q. Check this before submitting a new request so you do not create a duplicate. Paginated.',
    scope: 'read',
    inputSchema: z.strictObject({
      status: z.array(z.enum(FEATURE_REQUEST_STATUSES)).optional(),
      area: z.array(z.enum(FEATURE_REQUEST_AREAS)).optional(),
      q: text(100).optional().describe('Words to find in the title, problem or proposal'),
      limit: limit.optional(),
      cursor: cursor.optional(),
    }),
    call: (api, input) => api.get('/api/v1/feature-requests', input as Record<string, string>),
  },
  {
    name: 'create_enquiry',
    title: 'Create enquiry',
    description: `${WRITE_PREFIX} creates a new enquiry in the Studio pipeline, matching the customer by email (or creating them).${WRITE_FOOTER}`,
    scope: 'write',
    inputSchema: z.strictObject({
      customer: z.strictObject({
        name: text(120).min(1),
        email: z.string().trim().max(200).email().optional(),
        phone: text(40).optional(),
        organisation: text(120).optional(),
      }),
      type: z.enum(JOB_TYPE_IDS),
      title: text(160).optional(),
      start_date: isoDate.optional(),
      end_date: isoDate.optional(),
      guests: z.number().int().min(0).max(5000).optional(),
      tents_estimate: z.number().int().min(0).max(500).optional(),
      venue: text(200).optional(),
      postcode: text(12).optional(),
      source: text(40).optional().describe('Where it came from, e.g. email, phone, instagram (default email)'),
      source_email_url: z.url().max(1000).optional().describe('Link to the original email thread'),
      notes: z.string().trim().max(5000).optional(),
      reason,
    }),
    call: (api, input) => api.post('/api/v1/enquiries', input),
  },
  {
    name: 'update_booking',
    title: 'Update booking or enquiry',
    description: `${WRITE_PREFIX} updates a booking or enquiry: status, dates, guest/tent numbers, site details, agreement signed (and date) or next step. To cancel, set status to cancelled (nothing is ever deleted). Guest campsite bookings only accept status (cancelled/active) and dates, and any such change pauses their automatic emails until someone clears the hold in the Studio.${WRITE_FOOTER}`,
    scope: 'write',
    inputSchema: z.strictObject({
      id: bookingId,
      status: z.enum([...JOB_STAGE_IDS, 'cancelled', 'active']).optional(),
      start_date: isoDate.optional(),
      end_date: isoDate.optional(),
      setup_date: isoDate.optional(),
      takedown_date: isoDate.optional(),
      guests: z.number().int().min(0).max(5000).optional(),
      tents_estimate: z.number().int().min(0).max(500).optional(),
      site: z
        .strictObject({
          venue: text(200).optional(),
          postcode: text(12).optional(),
          what3words: text(80).optional(),
          campsite_location: text(200).optional(),
          pitch_detail: text(2000).optional(),
          access_notes: text(2000).optional(),
        })
        .optional(),
      agreement_signed: z.boolean().optional(),
      agreement_signed_at: isoDate.optional(),
      next_step: text(300).optional(),
      reason,
    }),
    call: (api, input) => api.patch(`/api/v1/bookings/${encodeURIComponent(String(input.id))}`, withoutKeys(input, ['id'])),
  },
  {
    name: 'add_note',
    title: 'Add note',
    description: `${WRITE_PREFIX} adds a dated note to a booking, enquiry or customer. Notes are appended; existing notes are never edited.${WRITE_FOOTER}`,
    scope: 'write',
    inputSchema: z.strictObject({
      target: z.strictObject({
        kind: z.enum(['booking', 'enquiry', 'customer']),
        id: z.string().trim().min(1).max(200).describe('Booking/enquiry id, or a customer id or email'),
      }),
      text: z.string().trim().min(1).max(2000),
      reason,
    }),
    call: (api, input) => api.post('/api/v1/notes', input),
  },
  {
    name: 'upsert_customer',
    title: 'Create or update customer',
    description: `${WRITE_PREFIX} creates a customer, or updates the one with this email (emails are matched case-insensitively, so this never creates duplicates).${WRITE_FOOTER}`,
    scope: 'write',
    inputSchema: z.strictObject({
      email: z.string().trim().max(200).email(),
      name: text(120).min(1).optional(),
      phone: text(40).optional(),
      organisation: text(120).optional(),
      source: text(40).optional(),
      reason,
    }),
    call: (api, input) => api.post('/api/v1/customers/upsert', input),
  },
  {
    name: 'allocate_kit_provisional',
    title: 'Allocate kit (provisional)',
    description: `${WRITE_PREFIX} provisionally allocates kit to a Studio job. It shows as Provisional in the Studio until someone confirms it. Check kit_availability first; you get a warning if this overbooks.${WRITE_FOOTER}`,
    scope: 'write',
    inputSchema: z.strictObject({
      booking_id: bookingId,
      item_id: z.string().trim().min(1).max(80).describe('Inventory item id from kit_availability'),
      qty: z.number().int().min(1).max(500),
      notes: text(300).optional(),
      reason,
    }),
    call: (api, input) => api.post('/api/v1/allocations', input),
  },
  {
    name: 'record_payment',
    title: 'Record manual payment',
    description: `${WRITE_PREFIX} records a payment received outside Stripe (Revolut, bank transfer, cash) against a booking. It does not take or refund money and never contacts Stripe.${WRITE_FOOTER}`,
    scope: 'write',
    inputSchema: z.strictObject({
      booking_id: bookingId,
      amount: z.number().positive().max(100000).describe('Amount in GBP, up to 2 decimal places'),
      method: z.enum(MANUAL_PAYMENT_METHODS),
      paid_date: isoDate.optional().describe('Date received (default today); not in the future'),
      type: z.enum(['deposit', 'balance', 'extra', 'damage_deposit']).optional(),
      reference: text(120).optional(),
      note: text(500).optional(),
      reason,
    }),
    call: (api, input) => api.post('/api/v1/payments', input),
  },
  {
    name: 'submit_feature_request',
    title: 'Submit feature request',
    description: `${WRITE_PREFIX} sends an idea, improvement or bug report about the website or Studio to the team's request inbox in the Studio. It does not change the site itself; the team reviews and builds it. First check list_feature_requests for a similar request (comment on that one instead). Give a short clear title, the problem in the user's own words, and the change you propose. Status starts as new and only the team can change it.${WRITE_FOOTER}`,
    scope: 'write',
    inputSchema: z.strictObject({
      title: text(120).min(3),
      problem: z.string().trim().min(3).max(2000).describe('What is painful or missing today, and who it affects'),
      proposal: z.string().trim().min(3).max(4000).describe('The suggested change, as concrete as possible'),
      area: z.enum(FEATURE_REQUEST_AREAS),
      kind: z.enum(FEATURE_REQUEST_KINDS).optional().describe('Default feature'),
      priority: z.enum(FEATURE_REQUEST_PRIORITIES).optional().describe('Default nice_to_have'),
      reason,
    }),
    call: (api, input) => api.post('/api/v1/feature-requests', input),
  },
  {
    name: 'comment_on_feature_request',
    title: 'Comment on feature request',
    description: `${WRITE_PREFIX} adds a comment to an existing feature request, e.g. more detail, an example, or a +1 with context. Comments are appended; nothing is edited or removed.${WRITE_FOOTER}`,
    scope: 'write',
    inputSchema: z.strictObject({
      id: z.string().trim().regex(/^FR-\d{4,6}$/).describe('Feature request id, e.g. FR-0001'),
      text: z.string().trim().min(1).max(2000),
      reason,
    }),
    call: (api, input) =>
      api.post(`/api/v1/feature-requests/${encodeURIComponent(String(input.id))}/comments`, withoutKeys(input, ['id'])),
  },
];

export function toolResult(outcome: ApiOutcome) {
  if (outcome.ok) {
    return { content: [{ type: 'text' as const, text: JSON.stringify(outcome.data, null, 2) }] };
  }
  const details = outcome.details ? `\n${JSON.stringify(outcome.details, null, 2)}` : '';
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `${outcome.message} (${outcome.code}, HTTP ${outcome.status})${details}` }],
  };
}

export function toolsForScope(scope: ApiScope): ToolDef[] {
  return TOOLS.filter((tool) => tool.scope === 'read' || scope === 'write');
}

/** Register the tools this key may use. A read-only key never sees the write tools. */
export function registerTools(server: McpServer, api: CosyApi, scope: ApiScope): void {
  for (const tool of toolsForScope(scope)) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations:
          tool.scope === 'read'
            ? { title: tool.title, readOnlyHint: true, openWorldHint: false }
            : { title: tool.title, readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      async (input: unknown) => toolResult(await tool.call(api, (input ?? {}) as Record<string, unknown>)),
    );
  }
}
