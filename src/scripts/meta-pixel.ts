type Fbq = (...args: unknown[]) => void;

declare global {
  interface Window {
    fbq?: Fbq;
    trackMeta?: typeof trackMeta;
  }
}

export type TrackMetaOptions = {
  /** Deduplicate this event; defaults to sessionStorage (InitiateCheckout). Use local for Purchase. */
  onceKey?: string;
  storage?: 'session' | 'local';
};

function storeFor(kind: 'session' | 'local'): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Fire a Meta Pixel standard event. No-ops if fbq is missing. Never throws into the booking UI. */
export function trackMeta(
  event: string,
  params?: Record<string, unknown>,
  opts?: TrackMetaOptions,
): void {
  try {
    const storage = storeFor(opts?.storage || 'session');
    if (opts?.onceKey && storage?.getItem(opts.onceKey)) return;
    if (typeof window.fbq !== 'function') return;
    if (params && Object.keys(params).length > 0) {
      window.fbq('track', event, params);
    } else {
      window.fbq('track', event);
    }
    if (opts?.onceKey) storage?.setItem(opts.onceKey, '1');
  } catch {
    /* never break booking */
  }
}

if (typeof window !== 'undefined') {
  window.trackMeta = trackMeta;
}
