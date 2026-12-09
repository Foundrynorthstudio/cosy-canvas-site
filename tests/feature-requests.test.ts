import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAuditEntry } from '../src/lib/api/audit';
import { revertAuditEntry } from '../src/lib/api/revert';
import type { FeatureRequest } from '../src/lib/feature-request-store';
import type { FakeKV } from './helpers/fake-kv';
import { get, post, READ_KEY, reason, resetEnv, routes, WRITE_KEY } from './helpers/harness';

let kv: FakeKV;
beforeEach(() => {
  kv = resetEnv();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const idea = {
  title: 'Filter the gallery by tent size',
  problem: 'Couples ask which photos show the 6m bell tent and we have to dig.',
  proposal: 'Add tent-size chips above the gallery.',
  area: 'website',
  reason: 'Trystan suggested it while planning a wedding',
};

const stored = () => kv.json<{ requests: FeatureRequest[] }>('feature-requests-v1.json')?.requests ?? [];
const submit = (body: Record<string, unknown> = idea, key?: string) => post(routes.featureRequests, '/api/v1/feature-requests', body, { key });
const comment = (id: string, text: string, key?: string) =>
  post(routes.featureRequestComments, `/api/v1/feature-requests/${id}/comments`, { text, reason }, { params: { id }, key });

describe('submitting feature requests', () => {
  it('stores a new request with sequential ids and defaults', async () => {
    const first = await submit();
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({
      id: 'FR-0001',
      title: idea.title,
      area: 'website',
      kind: 'feature',
      priority: 'nice_to_have',
      status: 'new',
      submitted_by: 'trystan',
      comments: [],
    });
    const second = await submit({ ...idea, title: 'Show deposit due date on booking page', kind: 'improvement', priority: 'urgent', area: 'bookings' });
    expect(second.body.data).toMatchObject({ id: 'FR-0002', kind: 'improvement', priority: 'urgent' });
    expect(stored().map((request) => request.id).sort()).toEqual(['FR-0001', 'FR-0002']);
  });

  it('warns about an open request with the same title but still saves', async () => {
    await submit();
    const again = await submit({ ...idea, title: idea.title.toUpperCase() });
    expect(again.status).toBe(201);
    expect(again.body.warnings.join(' ')).toMatch(/FR-0001 already has this title/);
  });

  it('refuses a read-only key', async () => {
    const res = await submit(idea, READ_KEY);
    expect(res.status).toBe(403);
    expect(stored()).toEqual([]);
  });

  it('rejects unknown fields, a status, and bad enums', async () => {
    expect((await submit({ ...idea, status: 'done' })).status).toBe(400);
    expect((await submit({ ...idea, submitted_by: 'jeremie' })).status).toBe(400);
    expect((await submit({ ...idea, area: 'pricing' })).status).toBe(400);
    expect((await submit({ ...idea, reason: undefined })).status).toBe(400);
    expect((await submit({ ...idea, title: 'x'.repeat(121) })).status).toBe(400);
    expect(stored()).toEqual([]);
  });
});

describe('listing feature requests', () => {
  it('filters by status, area and search, newest first', async () => {
    await submit();
    await new Promise((resolve) => setTimeout(resolve, 2));
    await submit({ ...idea, title: 'Crew rota page', problem: 'Rota lives in WhatsApp', proposal: 'Studio rota', area: 'studio' });
    const all = await get(routes.featureRequests, '/api/v1/feature-requests', { key: READ_KEY });
    expect(all.status).toBe(200);
    expect(all.body.data.map((request: { id: string }) => request.id)).toEqual(['FR-0002', 'FR-0001']);
    expect((await get(routes.featureRequests, '/api/v1/feature-requests?area=studio')).body.data.map((r: { id: string }) => r.id)).toEqual(['FR-0002']);
    expect((await get(routes.featureRequests, '/api/v1/feature-requests?q=bell%20tent')).body.data.map((r: { id: string }) => r.id)).toEqual(['FR-0001']);
    expect((await get(routes.featureRequests, '/api/v1/feature-requests?status=done')).body.data).toEqual([]);
    expect((await get(routes.featureRequests, '/api/v1/feature-requests?status=shipped')).status).toBe(400);
  });
});

describe('commenting', () => {
  it('appends comments and never edits earlier ones', async () => {
    await submit();
    await comment('FR-0001', 'Also on mobile');
    const res = await comment('FR-0001', 'And on the wedding page');
    expect(res.status).toBe(201);
    expect(res.body.data.comments.map((c: { text: string; author: string }) => [c.author, c.text])).toEqual([
      ['Claude (trystan)', 'Also on mobile'],
      ['Claude (trystan)', 'And on the wedding page'],
    ]);
  });

  it('404s for an unknown request, 400s for a bad id, refuses read keys', async () => {
    expect((await comment('FR-0009', 'Hello')).status).toBe(404);
    expect((await comment('../ops', 'Hello')).status).toBe(400);
    await submit();
    expect((await comment('FR-0001', 'Hello', READ_KEY)).status).toBe(403);
  });
});

describe('audit and revert', () => {
  it('audits a submission and reverting it declines the request instead of deleting it', async () => {
    const res = await submit();
    const entry = (await getAuditEntry(res.body.audit_id))!;
    expect(entry).toMatchObject({ actor: 'claude', keyId: 'trystan', action: 'submit_feature_request', reason: idea.reason });
    expect(entry.changes).toEqual([expect.objectContaining({ collection: 'featureRequests', id: 'FR-0001', op: 'create', before: null })]);

    await revertAuditEntry(res.body.audit_id, 'Jeremie');
    expect(stored()).toHaveLength(1);
    expect(stored()[0]).toMatchObject({ status: 'declined' });
    expect(stored()[0].statusHistory.at(-1)).toMatchObject({ by: 'Jeremie', from: 'new', to: 'declined' });
  });

  it('reverting a comment removes it, but refuses once more comments were added', async () => {
    await submit();
    const first = await comment('FR-0001', 'One');
    await revertAuditEntry(first.body.audit_id, 'Jeremie');
    expect(stored()[0].comments).toEqual([]);

    const second = await comment('FR-0001', 'Two');
    await comment('FR-0001', 'Three');
    await expect(revertAuditEntry(second.body.audit_id, 'Jeremie')).rejects.toMatchObject({ status: 409 });
    expect(stored()[0].comments.map((c) => c.text)).toEqual(['Two', 'Three']);
  });
});

describe('POST /api/studio/feature-requests/:id (Studio triage)', () => {
  async function triageAs(role: 'admin' | 'crew' | null, id: string, body: unknown, apiKey?: string) {
    vi.stubEnv('JOURNAL_SESSION_SECRET', 'test-session-secret-0123456789');
    const { createStudioToken, STUDIO_COOKIE } = await import('../src/lib/journal-auth');
    const route = await import('../src/pages/api/studio/feature-requests/[id]');
    const token = role ? createStudioToken({ email: `${role}@cosycanvasco.com`, name: role === 'admin' ? 'Jeremie' : 'Crew Carl', role }) : null;
    const headers = new Headers({ 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) });
    const response = await route.POST({
      params: { id },
      request: new Request(`https://cosycanvasco.com/api/studio/feature-requests/${id}`, { method: 'POST', headers, body: JSON.stringify(body) }),
      cookies: { get: (name: string) => (name === STUDIO_COOKIE && token ? { value: token } : undefined) },
    } as never);
    return { status: response.status, body: await response.json() };
  }

  it('lets an admin move status with a note and comment, recording history', async () => {
    await submit();
    const res = await triageAs('admin', 'FR-0001', { status: 'planned', note: 'For January', comment: 'Good idea' });
    expect(res.status).toBe(200);
    expect(stored()[0]).toMatchObject({ status: 'planned' });
    expect(stored()[0].statusHistory).toEqual([expect.objectContaining({ by: 'Jeremie', from: 'new', to: 'planned', note: 'For January' })]);
    expect(stored()[0].comments).toEqual([expect.objectContaining({ author: 'Jeremie', text: 'Good idea' })]);

    const listed = await get(routes.featureRequests, '/api/v1/feature-requests', { key: READ_KEY });
    expect(listed.body.data[0]).toMatchObject({ status: 'planned', status_history: [expect.objectContaining({ to: 'planned' })] });
  });

  it('refuses crew, no session, and API keys; validates the body', async () => {
    await submit();
    expect((await triageAs('crew', 'FR-0001', { status: 'done' })).status).toBe(403);
    expect((await triageAs(null, 'FR-0001', { status: 'done' })).status).toBe(403);
    expect((await triageAs(null, 'FR-0001', { status: 'done' }, WRITE_KEY)).status).toBe(403);
    expect((await triageAs('admin', 'FR-0001', { status: 'shipped' })).status).toBe(400);
    expect((await triageAs('admin', 'FR-0001', { delete: true })).status).toBe(400);
    expect((await triageAs('admin', 'FR-0001', {})).status).toBe(400);
    expect((await triageAs('admin', 'FR-0404', { status: 'done' })).status).toBe(404);
    expect(stored()[0].status).toBe('new');
  });
});
