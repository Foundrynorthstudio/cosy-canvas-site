import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Everything in a ConsentDescription may come from the client, so all of it goes through here. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ESCAPES[char]);
}

export interface ConsentPageInput {
  handle: string;
  description: ConsentDescription;
  error?: string;
}

export function renderConsentPage({ handle, description, error }: ConsentPageInput): string {
  const client = description.clientDomain
    ? `${escapeHtml(description.clientName)} <span class="muted">(${escapeHtml(description.clientDomain)})</span>`
    : `${escapeHtml(description.clientName)} <span class="muted">(unverified name)</span>`;
  const loopbackWarning = description.redirectIsLoopback
    ? `<p class="warn">This sends access to an app on this computer. Any local program could be listening, whatever name it shows. Only continue if you started this connection yourself.</p>`
    : '';
  const errorBlock = error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : '';

  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Connect Claude to Cosy Studio</title>
<style>
  body { font: 16px/1.5 system-ui, -apple-system, sans-serif; background: #f6f1e9; color: #2d2a26; margin: 0; padding: 2rem 1rem; }
  main { max-width: 32rem; margin: 0 auto; background: #fff; border-radius: 12px; padding: 1.75rem; box-shadow: 0 2px 12px rgba(0,0,0,.06); }
  h1 { font-size: 1.35rem; margin: 0 0 1rem; }
  .muted { color: #7a736a; font-size: .9em; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: .35rem 1rem; margin: 0 0 1.25rem; }
  dt { font-weight: 600; } dd { margin: 0; word-break: break-all; }
  label { display: block; font-weight: 600; margin-bottom: .35rem; }
  input[type=password] { width: 100%; box-sizing: border-box; padding: .6rem .7rem; border: 1px solid #c9c0b4; border-radius: 8px; font: inherit; }
  .actions { display: flex; gap: .75rem; margin-top: 1.25rem; }
  button { font: inherit; padding: .6rem 1.1rem; border-radius: 8px; border: 1px solid #2d2a26; cursor: pointer; }
  button[value=approve] { background: #2d2a26; color: #fff; }
  button[value=deny] { background: #fff; color: #2d2a26; }
  .error { background: #fde8e6; color: #8a1f11; padding: .6rem .8rem; border-radius: 8px; }
  .warn { background: #fff4d6; padding: .6rem .8rem; border-radius: 8px; }
  ul { padding-left: 1.2rem; }
</style>
</head>
<body>
<main>
  <h1>Connect to Cosy Studio</h1>
  ${errorBlock}
  <dl>
    <dt>App</dt><dd>${client}</dd>
    <dt>Sends access to</dt><dd>${escapeHtml(description.redirectHost)}</dd>
  </dl>
  ${loopbackWarning}
  <p>Paste your Cosy Studio API key. A read-only key lets Claude look at bookings, enquiries, kit, payments and events. A read-write key also lets it make the limited changes below, each logged in the Studio audit log with a reason:</p>
  <ul>
    <li>create enquiries, update bookings and enquiries, add notes</li>
    <li>add or update customers, provisionally allocate kit</li>
    <li>record Revolut, bank or cash payments</li>
  </ul>
  <p class="muted">It can never delete anything, email or message customers, or touch Stripe.</p>
  <form method="post" action="/authorize" autocomplete="off">
    <input type="hidden" name="handle" value="${escapeHtml(handle)}">
    <label for="api_key">API key</label>
    <input type="password" id="api_key" name="api_key" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="200" required>
    <div class="actions">
      <button type="submit" name="action" value="approve">Connect</button>
      <button type="submit" name="action" value="deny" formnovalidate>Cancel</button>
    </div>
  </form>
</main>
</body>
</html>`;
}
