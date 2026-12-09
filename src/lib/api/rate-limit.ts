import { getCloudflareEnv } from '../cloud-kv';
import { ApiError } from './errors';

export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export const READ_LIMITER = 'API_READ_LIMITER';
export const WRITE_LIMITER = 'API_WRITE_LIMITER';

/** Throws 429 when the Workers rate limiter rejects `key`. No binding (local dev) means no limit. */
export async function enforceRateLimit(binding: typeof READ_LIMITER | typeof WRITE_LIMITER, key: string): Promise<void> {
  const env = await getCloudflareEnv();
  const limiter = env?.[binding] as RateLimiterBinding | undefined;
  if (!limiter || typeof limiter.limit !== 'function') return;
  const { success } = await limiter.limit({ key });
  if (!success) {
    throw new ApiError(429, 'rate_limited', 'Too many requests. Slow down and retry shortly.', undefined, { 'Retry-After': '60' });
  }
}
