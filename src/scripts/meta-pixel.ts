type Fbq = (...args: unknown[]) => void;
type Gtag = (...args: unknown[]) => void;

declare global {
  interface Window {
    fbq?: Fbq;
    gtag?: Gtag;
    dataLayer?: unknown[];
    trackMeta?: typeof trackMeta;
    trackGa?: typeof trackGa;
  }
}

export type TrackOnceOptions = {
  /** Deduplicate this event; defaults to sessionStorage (checkout). Use local for purchase. */
  onceKey?: string;
  storage?: 'session' | 'local';
  /** Meta Pixel + Conversions API deduplication ID (passed as { eventID }). */
  eventId?: string;
};

function storeFor(kind: 'session' | 'local'): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

function gaDebugMode(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('ga_debug') === '1';
  } catch {
    return false;
  }
}

/** Fire a Meta Pixel standard event. No-ops if fbq is missing. Never throws into the booking UI. */
export function trackMeta(
  event: string,
  params?: Record<string, unknown>,
  opts?: TrackOnceOptions,
): void {
  try {
    const storage = storeFor(opts?.storage || 'session');
    if (opts?.onceKey && storage?.getItem(opts.onceKey)) return;
    if (typeof window.fbq !== 'function') return;
    const hasParams = Boolean(params && Object.keys(params).length > 0);
    if (opts?.eventId) {
      window.fbq('track', event, hasParams ? params : {}, { eventID: opts.eventId });
    } else if (hasParams) {
      window.fbq('track', event, params);
    } else {
      window.fbq('track', event);
    }
    if (opts?.onceKey) storage?.setItem(opts.onceKey, '1');
  } catch {
    /* never break booking */
  }
}

/** Fire a GA4 event via consent-gated gtag. No-ops if gtag is missing. Never throws. */
export function trackGa(
  event: string,
  params?: Record<string, unknown>,
  opts?: TrackOnceOptions,
): void {
  try {
    const storage = storeFor(opts?.storage || 'session');
    if (opts?.onceKey && storage?.getItem(opts.onceKey)) return;
    if (typeof window.gtag !== 'function') return;
    const payload: Record<string, unknown> = { ...(params || {}) };
    if (gaDebugMode()) payload.debug_mode = true;
    window.gtag('event', event, payload);
    if (opts?.onceKey) storage?.setItem(opts.onceKey, '1');
  } catch {
    /* never break booking */
  }
}

/** Public contact / lead clicks. Skips Studio admin and bare mailto:? share links. */
export function bindPublicContactTracking(): void {
  if (typeof document === 'undefined') return;
  if ((window as Window & { _cosyContactBound?: boolean })._cosyContactBound) return;
  (window as Window & { _cosyContactBound?: boolean })._cosyContactBound = true;

  document.addEventListener(
    'click',
    (event) => {
      try {
        const target = event.target as Element | null;
        const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
        if (!anchor) return;
        const href = (anchor.getAttribute('href') || '').trim();
        if (!href) return;
        // Studio admin surfaces stay out of public lead/contact metrics.
        if (
          window.location.pathname.startsWith('/studio') ||
          anchor.closest('[data-studio], .studio-shell, .ops-shell') ||
          href.startsWith('/studio')
        ) {
          return;
        }

        const lower = href.toLowerCase();
        if (lower.startsWith('mailto:?')) return;

        if (lower.startsWith('mailto:')) {
          const leadEl = anchor.closest('[data-lead]') as HTMLElement | null;
          const leadFromAttr = leadEl?.dataset.lead?.trim();
          const decoded = decodeURIComponent(href);
          const isConciergeSubject = /subject=cosy concierge/i.test(decoded);
          const isGuaranteeSubject = /subject=quality guarantee/i.test(decoded);
          const formName =
            leadFromAttr ||
            (isGuaranteeSubject ? 'quality_guarantee' : isConciergeSubject ? 'cosy_concierge' : '');
          if (formName) {
            trackGa('generate_lead', { form_name: formName });
          }
          trackGa('contact_click', { method: 'email' });
          return;
        }

        if (lower.startsWith('tel:')) {
          trackGa('contact_click', { method: 'phone' });
          return;
        }

        if (
          lower.startsWith('whatsapp:') ||
          lower.includes('wa.me/') ||
          lower.includes('api.whatsapp.com/') ||
          lower.includes('whatsapp.com/send')
        ) {
          trackGa('contact_click', { method: 'whatsapp' });
        }
      } catch {
        /* never break navigation */
      }
    },
    true,
  );
}

if (typeof window !== 'undefined') {
  window.trackMeta = trackMeta;
  window.trackGa = trackGa;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => bindPublicContactTracking());
  } else {
    bindPublicContactTracking();
  }
}
