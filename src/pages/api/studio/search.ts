import type { APIRoute } from 'astro';
import { deriveBookingStatus } from '../../../lib/booking';
import { getAllBookings } from '../../../lib/booking-store';
import { getFeatureRequests } from '../../../lib/feature-request-store';
import { assetDisplayName } from '../../../lib/ops-assets';
import { getOpsStore } from '../../../lib/ops-store';
import { crewMayAccess, sessionFromCookies } from '../../../lib/studio-access';

export const prerender = false;

interface SearchResult {
  kind: 'booking' | 'job' | 'asset' | 'request' | 'route';
  id: string;
  title: string;
  subtitle: string;
  href: string;
  badge?: string;
}

const QUICK_ROUTES: SearchResult[] = [
  { kind: 'route', id: 'ops', title: 'Operations Command Deck', subtitle: 'Live missions, fleet gauges & dispatch controls', href: '/studio/ops', badge: 'Control' },
  { kind: 'route', id: 'dev', title: 'Dev Console (Work Plans)', subtitle: 'Live local view of Trystan & Claude MCP requests', href: '/studio/dev', badge: 'Dev' },
  { kind: 'route', id: 'requests', title: 'Trystan Request Hub', subtitle: 'Paste or type bug reports & feature ideas', href: '/studio/requests', badge: 'Dev' },
  { kind: 'route', id: 'bookings', title: 'Bookings & Stays', subtitle: 'Manage customer stays, deposits & guest portal links', href: '/studio/bookings', badge: 'Stays' },
  { kind: 'route', id: 'scan', title: 'QR Kit Scanner', subtitle: 'Check kit in & out at Falkirk depot', href: '/studio/ops/scan', badge: 'Kit' },
  { kind: 'route', id: 'queue', title: 'Falkirk Drying & Prep Queue', subtitle: 'Track wet canvas, repairs & ready stock', href: '/studio/ops/queue', badge: 'Kit' },
  { kind: 'route', id: 'payments', title: 'Payments & Balances', subtitle: 'Invoices, deposits & chasing overdue balances', href: '/studio/ops/payments', badge: 'Money' },
  { kind: 'route', id: 'pricing', title: 'Pricing Settings', subtitle: 'Live tent, add-on & delivery pricing', href: '/studio/pricing', badge: 'Money' },
];

export const GET: APIRoute = async ({ request, cookies }) => {
  const session = await sessionFromCookies(cookies);
  if (!session) return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401 });

  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim().toLowerCase();
  const isCrew = session.role === 'crew';

  const results: SearchResult[] = [];

  for (const route of QUICK_ROUTES) {
    if (isCrew && !crewMayAccess(route.href)) continue;
    if (!q || route.title.toLowerCase().includes(q) || route.subtitle.toLowerCase().includes(q) || route.badge?.toLowerCase().includes(q)) {
      results.push(route);
    }
  }

  if (!q) {
    return new Response(JSON.stringify({ results: results.slice(0, 10) }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const [bookings, store, requests] = await Promise.all([
    isCrew ? Promise.resolve([]) : getAllBookings().catch(() => []),
    getOpsStore().catch(() => null),
    isCrew ? Promise.resolve([]) : getFeatureRequests().catch(() => []),
  ]);

  for (const b of bookings) {
    const hay = `${b.bookingRef} ${b.customerName} ${b.customerEmail} ${b.campsiteLocation || ''} ${b.tentType}`.toLowerCase();
    if (hay.includes(q)) {
      results.push({
        kind: 'booking',
        id: b.bookingRef,
        title: `${b.bookingRef} · ${b.customerName}`,
        subtitle: `${b.campsiteLocation || b.fulfillment} · ${b.checkinDate} → ${b.checkoutDate}`,
        href: `/studio/bookings/${encodeURIComponent(b.bookingRef)}`,
        badge: deriveBookingStatus(b),
      });
    }
  }

  if (store) {
    const clientById = new Map(store.clients.map((c) => [c.id, c.name]));
    if (!isCrew) {
      for (const j of store.jobs) {
        const client = clientById.get(j.clientId) || 'Client';
        const hay = `${j.id} ${j.title} ${client} ${j.venue || ''} ${j.stage}`.toLowerCase();
        if (hay.includes(q)) {
          results.push({
            kind: 'job',
            id: j.id,
            title: j.title,
            subtitle: `${client} · ${j.venue || 'Scotland'} · ${j.arrivalDate || 'TBC'}`,
            href: `/studio/ops/jobs/${encodeURIComponent(j.id)}`,
            badge: j.stage,
          });
        }
      }
    }

    for (const a of store.assets) {
      const display = assetDisplayName(a, store);
      const hay = `${a.code} ${display} ${a.inventoryItemId} ${a.status} ${a.location || ''}`.toLowerCase();
      if (hay.includes(q)) {
        results.push({
          kind: 'asset',
          id: a.code,
          title: `${a.code} · ${display}`,
          subtitle: `${a.status} · ${a.location || 'Falkirk Depot'}`,
          href: `/studio/ops/assets?q=${encodeURIComponent(a.code)}`,
          badge: a.status,
        });
      }
    }
  }

  for (const r of requests) {
    const hay = `${r.id} ${r.title} ${r.problem} ${r.area} ${r.status}`.toLowerCase();
    if (hay.includes(q)) {
      results.push({
        kind: 'request',
        id: r.id,
        title: `${r.id} · ${r.title}`,
        subtitle: `${r.area} · ${r.priority} · by ${r.submittedBy}`,
        href: `/studio/dev?id=${encodeURIComponent(r.id)}`,
        badge: r.status,
      });
    }
  }

  return new Response(JSON.stringify({ results: results.slice(0, 18) }), {
    headers: { 'Content-Type': 'application/json' },
  });
};
