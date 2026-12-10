import { getCloudflareEnv } from './cloud-kv';

/** Public (no login) form limiters, declared in wrangler.jsonc. Missing bindings (local dev) mean no limit. */
export const PUBLIC_FORM_LIMITER = 'PUBLIC_FORM_LIMITER';
export const PHOTO_UPLOAD_LIMITER = 'PHOTO_UPLOAD_LIMITER';

export async function publicRateLimitOk(binding: typeof PUBLIC_FORM_LIMITER | typeof PHOTO_UPLOAD_LIMITER, key: string): Promise<boolean> {
  const env = await getCloudflareEnv();
  const limiter = env?.[binding] as { limit(options: { key: string }): Promise<{ success: boolean }> } | undefined;
  if (!limiter || typeof limiter.limit !== 'function') return true;
  const { success } = await limiter.limit({ key });
  return success;
}

export function clientIp(request: Request): string {
  return request.headers.get('cf-connecting-ip') || 'unknown';
}
