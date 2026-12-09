import { describe, expect, it } from 'vitest';
import * as api from '../src/lib/api/schemas';
import * as store from '../src/lib/feature-request-store';
import * as mcp from '../mcp/src/tools';

const keys = (schema: { shape: Record<string, unknown> }) => Object.keys(schema.shape).sort();
const tool = (name: string) => mcp.TOOLS.find((entry) => entry.name === name)!;

describe('MCP tool schemas match the API', () => {
  it('uses the same enum values', () => {
    expect([...mcp.JOB_STAGE_IDS]).toEqual(api.JOB_STAGE_IDS);
    expect([...mcp.JOB_TYPE_IDS]).toEqual(api.JOB_TYPE_IDS);
    expect([...mcp.GUEST_STATUSES]).toEqual([...api.GUEST_STATUSES]);
    expect([...mcp.PAYMENT_STATUSES]).toEqual([...api.PAYMENT_STATUSES]);
    expect([...mcp.MANUAL_PAYMENT_METHODS]).toEqual([...api.MANUAL_PAYMENT_METHODS]);
    expect([...mcp.FEATURE_REQUEST_AREAS]).toEqual([...store.FEATURE_REQUEST_AREAS]);
    expect([...mcp.FEATURE_REQUEST_KINDS]).toEqual([...store.FEATURE_REQUEST_KINDS]);
    expect([...mcp.FEATURE_REQUEST_PRIORITIES]).toEqual([...store.FEATURE_REQUEST_PRIORITIES]);
    expect([...mcp.FEATURE_REQUEST_STATUSES]).toEqual([...store.FEATURE_REQUEST_STATUSES]);
  });

  it.each([
    ['create_enquiry', api.createEnquiryBody, []],
    ['update_booking', api.updateBookingBody, ['id']],
    ['add_note', api.addNoteBody, []],
    ['upsert_customer', api.upsertCustomerBody, []],
    ['allocate_kit_provisional', api.allocateKitBody, []],
    ['record_payment', api.recordPaymentBody, []],
    ['submit_feature_request', api.createFeatureRequestBody, []],
    ['comment_on_feature_request', api.featureRequestCommentBody, ['id']],
  ] as const)('%s sends exactly the fields the API accepts', (name, body, pathParams) => {
    const toolKeys = keys(tool(name).inputSchema).filter((key) => !(pathParams as readonly string[]).includes(key));
    expect(toolKeys).toEqual(keys(body as unknown as { shape: Record<string, unknown> }));
  });

  it.each([
    ['list_bookings', api.bookingsQuery, []],
    ['get_booking', null, ['id']],
    ['list_enquiries', api.enquiriesQuery, []],
    ['kit_availability', api.kitQuery, []],
    ['list_payments', api.paymentsQuery, []],
    ['event_capacity', api.eventsQuery, []],
    ['list_feature_requests', api.featureRequestsQuery, []],
  ] as const)('%s only sends query params the API accepts', (name, query, pathParams) => {
    const toolKeys = keys(tool(name).inputSchema).filter((key) => !(pathParams as readonly string[]).includes(key));
    expect(toolKeys).toEqual(query ? keys(query as unknown as { shape: Record<string, unknown> }) : []);
  });
});
