import {
  createFeatureRequestFromStudio,
  getFeatureRequests,
  updateFeatureRequestFromStudio,
  type FeatureRequest,
  type FeatureRequestArea,
  type FeatureRequestKind,
  type FeatureRequestPriority,
  type FeatureRequestStatus,
  type StudioCreateFeatureRequestInput,
  type StudioFeatureRequestUpdate,
} from './feature-request-store';

export type DevSyncMode = 'prod_full' | 'prod_read_api' | 'local';

export interface DevSyncStatus {
  mode: DevSyncMode;
  prodUrl: string;
  label: string;
  canWriteProd: boolean;
  error?: string;
}

function env(name: string): string {
  const fromProcess = typeof process !== 'undefined' ? process.env?.[name] : undefined;
  const fromMeta = (import.meta.env as Record<string, string | undefined>)[name];
  return (fromProcess || fromMeta || '').trim();
}

/** True when running locally (astro dev / wrangler dev) rather than on Cloudflare Workers production. */
export function isLocalDevRuntime(): boolean {
  if (import.meta.env.DEV) return true;
  const prodUrl = env('COSY_PROD_URL');
  return Boolean(prodUrl && (env('COSY_DEV_SYNC_KEY') || env('COSY_PROD_API_KEY') || env('COSY_API_KEY')));
}

export function getDevSyncConfig(): DevSyncStatus {
  const prodUrl = (env('COSY_PROD_URL') || 'https://cosycanvasco.com').replace(/\/+$/, '');
  const syncKey = env('COSY_DEV_SYNC_KEY') || env('DEV_DASHBOARD_SYNC_KEY');
  const apiKey = env('COSY_PROD_API_KEY') || env('COSY_API_KEY');
  const allowProxy = import.meta.env.DEV || env('COSY_ENABLE_DEV_PROXY') === '1';

  if (allowProxy && syncKey.length >= 24) {
    return {
      mode: 'prod_full',
      prodUrl,
      label: `Live Prod KV (${new URL(prodUrl).host})`,
      canWriteProd: true,
    };
  }
  if (allowProxy && apiKey.length >= 24) {
    return {
      mode: 'prod_read_api',
      prodUrl,
      label: `Live Prod API (${new URL(prodUrl).host})`,
      canWriteProd: false,
    };
  }
  return {
    mode: 'local',
    prodUrl,
    label: import.meta.env.DEV ? 'Local Dev Store' : 'Production Cloud KV',
    canWriteProd: true,
  };
}

interface ApiV1RequestRow {
  id: string;
  created_at: string;
  updated_at: string;
  title: string;
  problem: string;
  proposal: string;
  area: FeatureRequestArea;
  kind: FeatureRequestKind;
  priority: FeatureRequestPriority;
  submitted_by: string;
  status: FeatureRequestStatus;
  comments: Array<{ at: string; author: string; text: string }>;
  status_history: Array<{ at: string; by: string; from: FeatureRequestStatus; to: FeatureRequestStatus; note?: string }>;
}

function mapApiV1Row(row: ApiV1RequestRow): FeatureRequest {
  return {
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    title: row.title,
    problem: row.problem,
    proposal: row.proposal,
    area: row.area,
    kind: row.kind,
    priority: row.priority,
    submittedBy: row.submitted_by,
    source: row.submitted_by === 'Studio' ? 'studio_ui' : 'claude_mcp',
    status: row.status,
    comments: row.comments ?? [],
    statusHistory: row.status_history ?? [],
  };
}

/** Load feature requests for the Dev Dashboard, proxying live production when configured in `.env`. */
export async function loadDevRequests(): Promise<{ requests: FeatureRequest[]; sync: DevSyncStatus }> {
  const sync = getDevSyncConfig();
  if (sync.mode === 'local') {
    return { requests: await getFeatureRequests(), sync };
  }

  try {
    if (sync.mode === 'prod_full') {
      const key = env('COSY_DEV_SYNC_KEY') || env('DEV_DASHBOARD_SYNC_KEY');
      const res = await fetch(`${sync.prodUrl}/api/dev-sync/feature-requests`, {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`Prod sync returned ${res.status}`);
      const json = (await res.json()) as { requests?: FeatureRequest[] };
      return { requests: json.requests ?? [], sync };
    }

    const apiKey = env('COSY_PROD_API_KEY') || env('COSY_API_KEY');
    const res = await fetch(`${sync.prodUrl}/api/v1/feature-requests`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`Prod API returned ${res.status}`);
    const json = (await res.json()) as { data?: ApiV1RequestRow[] };
    return { requests: (json.data ?? []).map(mapApiV1Row), sync };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to reach production';
    return {
      requests: await getFeatureRequests(),
      sync: { ...sync, mode: 'local', label: 'Local Fallback (Prod Unreachable)', error: message },
    };
  }
}

/** Create a request from Studio UI, proxying to production if `prod_full` or `prod_read_api` is configured. */
export async function createDevRequest(input: StudioCreateFeatureRequestInput): Promise<{
  request: FeatureRequest;
  sync: DevSyncStatus;
}> {
  const sync = getDevSyncConfig();
  if (sync.mode === 'prod_full') {
    const key = env('COSY_DEV_SYNC_KEY') || env('DEV_DASHBOARD_SYNC_KEY');
    const res = await fetch(`${sync.prodUrl}/api/dev-sync/feature-requests`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create', input }),
    });
    if (res.ok) {
      const json = (await res.json()) as { request: FeatureRequest };
      return { request: json.request, sync };
    }
  }
  const request = await createFeatureRequestFromStudio(input);
  return { request, sync };
}

/** Update a request from Studio / Dev Dashboard, syncing live to production when `prod_full` is configured. */
export async function updateDevRequest(
  id: string,
  by: string,
  update: StudioFeatureRequestUpdate,
): Promise<{ request: FeatureRequest | null; sync: DevSyncStatus }> {
  const sync = getDevSyncConfig();
  if (sync.mode === 'prod_full') {
    const key = env('COSY_DEV_SYNC_KEY') || env('DEV_DASHBOARD_SYNC_KEY');
    const res = await fetch(`${sync.prodUrl}/api/dev-sync/feature-requests`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update', id, by, update }),
    });
    if (res.ok) {
      const json = (await res.json()) as { request: FeatureRequest | null };
      return { request: json.request, sync };
    }
  }
  if (sync.mode === 'prod_read_api' && update.comment) {
    const apiKey = env('COSY_PROD_API_KEY') || env('COSY_API_KEY');
    await fetch(`${sync.prodUrl}/api/v1/feature-requests/${encodeURIComponent(id)}/comments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: update.comment, reason: 'Reply from Dev Dashboard' }),
    }).catch(() => {});
  }
  const request = await updateFeatureRequestFromStudio(id, by, update);
  return { request, sync };
}
