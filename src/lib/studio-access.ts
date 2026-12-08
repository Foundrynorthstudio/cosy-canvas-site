import { parseStudioSession, STUDIO_COOKIE, type StudioSession } from './journal-auth';

export type StudioRole = 'admin' | 'crew';

const CREW_PATH_PREFIXES = [
  '/studio/ops/scan',
  '/studio/ops/assets',
  '/studio/ops/kits',
  '/studio/ops/queue',
  '/studio/login',
  '/studio/account',
  '/api/studio/login',
  '/api/studio/account-password',
  '/api/studio/ops/scan',
];

/** Crew may also hit generic Ops CRUD for assets/kits/maintenance only. */
const CREW_API_COLLECTIONS = new Set(['assets', 'kits', 'maintenanceLogs', 'scanEvents']);

export function sessionFromCookies(cookies: { get: (name: string) => { value: string } | undefined }): StudioSession | null {
  return parseStudioSession(cookies.get(STUDIO_COOKIE)?.value);
}

export function isCrewSession(session: StudioSession | null | undefined): boolean {
  return session?.role === 'crew';
}

export function crewMayAccess(pathname: string): boolean {
  if (CREW_PATH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return true;
  }
  const collectionMatch = pathname.match(/^\/api\/studio\/ops\/([^/]+)/);
  if (collectionMatch && CREW_API_COLLECTIONS.has(collectionMatch[1])) return true;
  return false;
}

export function denyCrewHtml(): Response {
  return new Response(null, { status: 302, headers: { Location: '/studio/ops/scan?error=crew' } });
}

export function denyCrewJson(): Response {
  return new Response(JSON.stringify({ error: 'Crew accounts can only scan and log kit condition.' }), {
    status: 403,
    headers: { 'Content-Type': 'application/json' },
  });
}
