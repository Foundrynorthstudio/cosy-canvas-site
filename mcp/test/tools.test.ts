import { describe, expect, it } from 'vitest';
import { buildPath, CosyApi, identifyKey } from '../src/api';
import { escapeHtml } from '../src/consent';
import { registerTools, toolResult, TOOLS, toolsForScope, WRITE_PREFIX } from '../src/tools';
import { FakeCosyApi } from './helpers/cloudflare-workers';

const READ_TOOLS = ['list_bookings', 'get_booking', 'list_enquiries', 'kit_availability', 'list_payments', 'event_capacity', 'list_feature_requests'];
const WRITE_TOOLS = [
  'create_enquiry',
  'update_booking',
  'add_note',
  'upsert_customer',
  'allocate_kit_provisional',
  'record_payment',
  'submit_feature_request',
  'comment_on_feature_request',
];

function fakeApi(scope: 'read' | 'write' = 'write') {
  const upstream = new FakeCosyApi();
  upstream.keys.set('the-key', { keyId: 'trystan', scope });
  return { upstream, api: new CosyApi(upstream, 'the-key') };
}

describe('tool registry', () => {
  it('has the twelve tools from the spec plus the three feature request tools', () => {
    expect(TOOLS.map((tool) => tool.name).sort()).toEqual([...READ_TOOLS, ...WRITE_TOOLS].sort());
  });

  it('marks write tools as making changes and read tools as read-only', () => {
    const registered: { name: string; config: { description: string; annotations: Record<string, unknown> } }[] = [];
    const server = { registerTool: (name: string, config: never) => registered.push({ name, config }) };
    registerTools(server as never, fakeApi().api, 'write');
    for (const { name, config } of registered) {
      if (READ_TOOLS.includes(name)) {
        expect(config.annotations).toMatchObject({ readOnlyHint: true });
        expect(config.description.startsWith(WRITE_PREFIX)).toBe(false);
      } else {
        expect(config.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
        expect(config.description.startsWith(WRITE_PREFIX)).toBe(true);
        expect(config.description).toMatch(/Never sends emails/);
        expect(config.description).toMatch(/audit log/);
      }
    }
  });

  it('gives a read-only key the read tools only', () => {
    expect(toolsForScope('read').map((tool) => tool.name)).toEqual(READ_TOOLS);
    expect(toolsForScope('write')).toHaveLength(15);
  });

  it('requires a reason on every write tool and rejects unknown fields everywhere', () => {
    for (const tool of TOOLS) {
      expect(tool.inputSchema.safeParse({ __proto_pollution: 1, surprise: true }).success, tool.name).toBe(false);
      if (tool.scope === 'write') expect(Object.keys(tool.inputSchema.shape)).toContain('reason');
    }
    const update = TOOLS.find((tool) => tool.name === 'update_booking')!;
    expect(update.inputSchema.safeParse({ id: 'job-1', guests: 4 }).success).toBe(false);
    expect(update.inputSchema.safeParse({ id: 'job-1', guests: 4, reason: 'Client emailed' }).success).toBe(true);
    expect(update.inputSchema.safeParse({ id: 'job-1', price: 4, reason: 'Client emailed' }).success).toBe(false);
  });
});

describe('tools call the API', () => {
  const cases: [string, Record<string, unknown>, { method: string; path: string; query?: Record<string, string>; body?: unknown }][] = [
    [
      'list_bookings',
      { status: ['confirmed', 'balance_due'], type: ['wedding'], from: '2027-05-01', limit: 10 },
      { method: 'GET', path: '/api/v1/bookings', query: { status: 'confirmed,balance_due', type: 'wedding', from: '2027-05-01', limit: '10' } },
    ],
    ['get_booking', { id: 'CC-AB/12' }, { method: 'GET', path: '/api/v1/bookings/CC-AB%2F12', query: {} }],
    ['list_enquiries', { status: ['quote'] }, { method: 'GET', path: '/api/v1/enquiries', query: { status: 'quote' } }],
    [
      'kit_availability',
      { from: '2027-07-01', to: '2027-07-03', provisional: true },
      { method: 'GET', path: '/api/v1/kit', query: { from: '2027-07-01', to: '2027-07-03', provisional: 'true' } },
    ],
    ['list_payments', { booking_id: 'job-1', source: 'ops' }, { method: 'GET', path: '/api/v1/payments', query: { booking_id: 'job-1', source: 'ops' } }],
    ['event_capacity', {}, { method: 'GET', path: '/api/v1/events', query: {} }],
    [
      'create_enquiry',
      { customer: { name: 'Ann' }, type: 'wedding', reason: 'Email in' },
      { method: 'POST', path: '/api/v1/enquiries', body: { customer: { name: 'Ann' }, type: 'wedding', reason: 'Email in' } },
    ],
    [
      'update_booking',
      { id: 'job-1', status: 'cancelled', reason: 'Client cancelled' },
      { method: 'PATCH', path: '/api/v1/bookings/job-1', body: { status: 'cancelled', reason: 'Client cancelled' } },
    ],
    [
      'add_note',
      { target: { kind: 'booking', id: 'job-1' }, text: 'Hi', reason: 'Call notes' },
      { method: 'POST', path: '/api/v1/notes', body: { target: { kind: 'booking', id: 'job-1' }, text: 'Hi', reason: 'Call notes' } },
    ],
    ['upsert_customer', { email: 'a@b.co', reason: 'New lead' }, { method: 'POST', path: '/api/v1/customers/upsert', body: { email: 'a@b.co', reason: 'New lead' } }],
    [
      'allocate_kit_provisional',
      { booking_id: 'job-1', item_id: 'inv-1', qty: 2, reason: 'Pencil in' },
      { method: 'POST', path: '/api/v1/allocations', body: { booking_id: 'job-1', item_id: 'inv-1', qty: 2, reason: 'Pencil in' } },
    ],
    [
      'record_payment',
      { booking_id: 'job-1', amount: 50, method: 'revolut', reason: 'Paid' },
      { method: 'POST', path: '/api/v1/payments', body: { booking_id: 'job-1', amount: 50, method: 'revolut', reason: 'Paid' } },
    ],
    [
      'list_feature_requests',
      { status: ['new', 'planned'], q: 'gallery' },
      { method: 'GET', path: '/api/v1/feature-requests', query: { status: 'new,planned', q: 'gallery' } },
    ],
    [
      'submit_feature_request',
      { title: 'Gallery filter', problem: 'Hard to find', proposal: 'Add filter', area: 'website', reason: 'Trystan idea' },
      {
        method: 'POST',
        path: '/api/v1/feature-requests',
        body: { title: 'Gallery filter', problem: 'Hard to find', proposal: 'Add filter', area: 'website', reason: 'Trystan idea' },
      },
    ],
    [
      'comment_on_feature_request',
      { id: 'FR-0001', text: 'Also mobile', reason: 'More detail' },
      { method: 'POST', path: '/api/v1/feature-requests/FR-0001/comments', body: { text: 'Also mobile', reason: 'More detail' } },
    ],
  ];

  it.each(cases)('%s', async (name, input, expected) => {
    const { upstream, api } = fakeApi();
    const tool = TOOLS.find((entry) => entry.name === name)!;
    const parsed = tool.inputSchema.parse(input) as Record<string, unknown>;
    const outcome = await tool.call(api, parsed);
    expect(outcome.ok).toBe(true);
    expect(upstream.calls).toHaveLength(1);
    expect(upstream.calls[0]).toMatchObject({ ...expected, auth: 'Bearer the-key' });
    if (!expected.body) expect(upstream.calls[0].body).toBeUndefined();
  });

  it('never uses DELETE or PUT', async () => {
    const { upstream, api } = fakeApi();
    for (const [name, input] of cases) {
      const tool = TOOLS.find((entry) => entry.name === name)!;
      await tool.call(api, tool.inputSchema.parse(input) as Record<string, unknown>);
    }
    expect(new Set(upstream.calls.map((entry) => entry.method))).toEqual(new Set(['GET', 'POST', 'PATCH']));
  });
});

describe('results and errors', () => {
  it('turns API errors into tool errors Claude can read', async () => {
    const { upstream, api } = fakeApi();
    upstream.respond = () => ({ status: 409, body: { error: { code: 'conflict', message: 'Already reverted.', details: [{ field: 'guests' }] } } });
    const result = toolResult(await api.get('/api/v1/bookings'));
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/Already reverted\. \(conflict, HTTP 409\)/);
    expect(result.content[0].text).toMatch(/"field": "guests"/);
  });

  it('reports a revoked key', async () => {
    const upstream = new FakeCosyApi();
    const result = toolResult(await new CosyApi(upstream, 'revoked').get('/api/v1/bookings'));
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/revoked/);
  });

  it('reports an unreachable API', async () => {
    const api = new CosyApi({ fetch: async () => Promise.reject(new Error('down')) }, 'k');
    expect(await api.get('/x')).toMatchObject({ ok: false, status: 502, code: 'api_unreachable' });
  });

  it('identifies keys through whoami', async () => {
    const { upstream } = fakeApi('read');
    expect(await identifyKey(upstream, 'the-key')).toEqual({ keyId: 'trystan', scope: 'read' });
    expect(await identifyKey(upstream, 'wrong')).toBeNull();
  });

  it('builds query strings, skipping empty values', () => {
    expect(buildPath('/p', { a: ['x', 'y'], b: undefined, c: '', d: 0, e: false, f: [] })).toBe('/p?a=x%2Cy&d=0&e=false');
  });

  it('escapes HTML on the consent page', () => {
    expect(escapeHtml(`<script>"x"&'y'</script>`)).toBe('&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;');
  });
});
