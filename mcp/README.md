# Cosy Studio for Claude: API and MCP server

Claude can read Cosy Studio data and make a small set of safe changes, through two pieces:

| Piece | URL | What it is |
| --- | --- | --- |
| MCP server | `https://cosy-studio-mcp.wandering-sunset-8b84.workers.dev/mcp` | The `cosy-studio-mcp` Worker (this folder). Add this URL to Claude as a custom connector. |
| REST API | `https://cosycanvasco.com/api/v1` | Routes in the main site Worker (`src/pages/api/v1`). The MCP server calls these. You can also call them directly with a key. |

```
Claude ──OAuth token──▶ cosy-studio-mcp ──Service Binding + API key──▶ cosy-canvas-site /api/v1 ──▶ KV (COSY_DATA)
```

The MCP server holds no data and has no access to the site's KV. Every tool call goes through `/api/v1` with the API key the user pasted when connecting. The API applies the same key checks, rate limits, validation and audit log whether a call comes from Claude or from a script.

## The hard rules, and how they are enforced

- **No deletes.** No `/api/v1` route exports `DELETE` or `PUT`. Each route has a catch-all that answers 405, and a DELETE gets the message "Cancel by changing status instead". Cancelling a job sets it to `lost`. Cancelling a guest booking sets `manualStatus: "cancelled"`; the booking and its payments are kept. Notes and activity are only ever appended. `tests/no-delete.test.ts` scans the route files and checks that no write lowers any record count.
- **No customer contact.** Every API request runs as source `claude` (`runAsSource` in `src/lib/outbound-guard.ts`). While that is set, `sendHtmlEmail`, `getStripe`/`getStripeAsync` and the Meta Conversions API throw instead of sending. The write code also never calls them. The daily guest-email cron skips any booking that is cancelled or on an auto-email hold. `tests/no-notification.test.ts` checks every write against spies on email, Stripe, Meta and `fetch`.
- **Audit log.** Every write records who (`claude`, plus the key id), when, a before/after diff of each record it touched, and the required `reason`. The entry is written before the data is saved, and marked `failed` if the save fails. See [Audit log and revert](#audit-log-and-revert).
- **Validated input.** All bodies and query strings use strict zod schemas: unknown fields return 400. No endpoint can change pricing, rates, quote lines, users, staff, permissions, mail settings or site settings. Those fields aren't in any schema.

## API keys

Keys are stored as two Worker secrets on `cosy-canvas-site`, each a comma-separated list of `keyId:secret`:

| Secret | Grants |
| --- | --- |
| `CLAUDE_API_KEYS_READ` | read-only (`GET` endpoints) |
| `CLAUDE_API_KEYS_WRITE` | read and write |

Key ids are 1–40 letters, digits, `-` or `_`. The id is what appears in the audit log. Secrets must be at least 24 characters, and shorter ones are ignored. Generate one with `openssl rand -base64 36 | tr '+/' '-_' | tr -d '='`.

Current keys: `trystan` (read-write) and `spare-read` (read-only).

**Add or rotate a key.** Put the old and new secrets in the list together, move clients across, then remove the old one:

```sh
npx wrangler secret put CLAUDE_API_KEYS_WRITE   # paste: trystan:OLDSECRET,trystan-2:NEWSECRET
# reconnect Claude with the new key, then:
npx wrangler secret put CLAUDE_API_KEYS_WRITE   # paste: trystan-2:NEWSECRET
```

**Revoke a key.** Remove it from the list, or delete the secret entirely (`npx wrangler secret delete CLAUDE_API_KEYS_WRITE`). This takes effect on the next request, including for Claude sessions that are already connected: the MCP server forwards the stored key on every call, so the API starts answering 401.

Secret changes apply straight away; no redeploy is needed.

## Rate limits

Workers Rate Limiting, counted per key id:

| Limiter | Limit |
| --- | --- |
| `API_READ_LIMITER` | 120 requests/minute per key; also counts failed logins per IP |
| `API_WRITE_LIMITER` | 20 writes/minute per key |
| `CONSENT_LIMITER` (MCP Worker) | 10 key submissions/minute per IP on the connect page |

Over the limit, the API returns `429` with `Retry-After: 60`.

## Connect Claude (custom connector)

1. In Claude, open **Settings → Connectors → Add custom connector**. On a Team or Enterprise plan, an owner adds it under **Organization settings → Connectors** first.
2. Name: `Cosy Studio`. URL: `https://cosy-studio-mcp.wandering-sunset-8b84.workers.dev/mcp`. Leave the OAuth client fields empty, because Claude registers itself.
3. Click **Connect**. A Cosy Studio page opens: paste your API key and click **Connect**.
4. A read-write key shows all 15 tools; a read-only key shows the 7 read tools. In a chat, enable the connector from the tools menu.

To disconnect, remove the connector in Claude. To cut access off completely, revoke the key (see above).

## Tools

Write tools are annotated `readOnlyHint: false, destructiveHint: false`, their descriptions start with **MAKES CHANGES:**, and they all require `reason`. They are only listed for a read-write key.

| Tool | API call | Notes |
| --- | --- | --- |
| `list_bookings` | `GET /bookings` | Confirmed/closed jobs and guest bookings. `lost`/`cancelled` only when asked for. |
| `get_booking` | `GET /bookings/:id` | Job id (`job-…`/`job_…`) or guest booking ref. |
| `list_enquiries` | `GET /enquiries` | Jobs at `enquiry`, `quote`, `agreement_sent`. |
| `kit_availability` | `GET /kit` | Stock and allocations; peak daily demand when `from`/`to` are given. |
| `list_payments` | `GET /payments` | Ops and guest payments. Never card details. |
| `event_capacity` | `GET /events` | Tents booked vs capacity per event/wedding. |
| `create_enquiry` | `POST /enquiries` | Matches the customer by email or creates them. |
| `update_booking` | `PATCH /bookings/:id` | Status (`cancelled` = lost for jobs), dates, numbers, site, agreement, next step. |
| `add_note` | `POST /notes` | Appends a dated `[YYYY-MM-DD Claude]` note to a booking, enquiry or customer. |
| `upsert_customer` | `POST /customers/upsert` | Matched on email, case-insensitive. Never creates duplicates. |
| `allocate_kit_provisional` | `POST /allocations` | Jobs only. Shows as **Provisional** until someone unticks it on the job page. |
| `record_payment` | `POST /payments` | Revolut, bank transfer, cash or other. Never touches Stripe. |
| `list_feature_requests` | `GET /feature-requests` | Site ideas sent to the team, with status, comments and history. Used to avoid duplicates. |
| `submit_feature_request` | `POST /feature-requests` | Adds an idea or bug to **Studio → Requests** as `new`. Does not change the site. |
| `comment_on_feature_request` | `POST /feature-requests/:id/comments` | Appends a comment. Claude can never change a request's status. |

## REST API reference

All responses are JSON. Lists return `{ data, next_cursor, total }`: pass `cursor=<next_cursor>` for the next page, with `limit` between 1 and 100 (default 50). Dates are ISO 8601 (`YYYY-MM-DD`), and timestamps are ISO 8601 UTC. Errors return `{ error: { code, message, details? } }`.

| Method | Path | Scope | Query / body |
| --- | --- | --- | --- |
| GET | `/api/v1/whoami` | read | Returns `{ key_id, scope }`. |
| GET | `/api/v1/bookings` | read | `status`, `type` (comma lists), `kind=guest\|job`, `from`, `to`, `updated_since`, `limit`, `cursor` |
| GET | `/api/v1/bookings/:id` | read | |
| PATCH | `/api/v1/bookings/:id` | write | `status`, `start_date`, `end_date`, `setup_date`, `takedown_date`, `guests`, `tents_estimate`, `site{venue,postcode,what3words,campsite_location,pitch_detail,access_notes}`, `agreement_signed`, `agreement_signed_at`, `next_step`, `reason` |
| GET | `/api/v1/enquiries` | read | `status`, `type`, `from`, `to`, `updated_since`, `limit`, `cursor` |
| POST | `/api/v1/enquiries` | write | `customer{name,email,phone,organisation}`, `type`, `title`, `start_date`, `end_date`, `guests`, `tents_estimate`, `venue`, `postcode`, `source`, `source_email_url`, `notes`, `reason` |
| GET | `/api/v1/customers/:id` | read | Client id or email. Returns name, email and phone only. |
| POST | `/api/v1/customers/upsert` | write | `email`, `name`, `phone`, `organisation`, `source`, `reason` |
| GET | `/api/v1/kit` | read | `from`, `to`, `category`, `location`, `booking_id`, `provisional`, `limit`, `cursor` |
| POST | `/api/v1/allocations` | write | `booking_id`, `item_id`, `qty`, `notes`, `reason` |
| GET | `/api/v1/payments` | read | `status`, `booking_id`, `source=ops\|guest_stripe\|guest_manual`, `from`, `to`, `updated_since`, `limit`, `cursor` |
| POST | `/api/v1/payments` | write | `booking_id`, `amount` (GBP, at most 2dp), `method=revolut\|bank_transfer\|cash\|other`, `paid_date`, `type` (jobs only), `reference`, `note`, `reason` |
| GET | `/api/v1/events` | read | `status`, `type`, `from`, `to`, `updated_since`, `limit`, `cursor` |
| POST | `/api/v1/notes` | write | `target{kind=booking\|enquiry\|customer,id}`, `text`, `reason` |
| GET | `/api/v1/feature-requests` | read | `status`, `area` (comma lists), `q`, `limit`, `cursor` |
| POST | `/api/v1/feature-requests` | write | `title`, `problem`, `proposal`, `area=website\|bookings\|studio\|ops\|payments\|kit\|emails\|other`, `kind=feature\|improvement\|bug\|content`, `priority=nice_to_have\|important\|urgent`, `reason` |
| POST | `/api/v1/feature-requests/:id/comments` | write | `text`, `reason` |

Writes return the updated record plus `audit_id` and any `warnings` (for example overbooking, or an auto-email hold being set).

```sh
curl -H "Authorization: Bearer $COSY_KEY" "https://cosycanvasco.com/api/v1/enquiries?status=enquiry,quote"

curl -X PATCH -H "Authorization: Bearer $COSY_KEY" -H "Content-Type: application/json" \
  -d '{"next_step":"Send quote Friday","reason":"Agreed on call"}' \
  https://cosycanvasco.com/api/v1/bookings/job-jamie-2027
```

## Audit log and revert

**Studio → Audit** (`/studio/audit`, admins only) lists every change made through the API, newest first. Each entry shows the action, the key id, the reason, and a before/after table for each record. It can be filtered by action or by who made the change.

**Revert** is available to both admins. It puts back the values the change wrote and is itself audited, as `revert` by the admin's name.

- It refuses with a conflict, naming the fields, if any field the change wrote has been edited since. A revert never silently overwrites later work.
- Reverting a created enquiry marks the job **lost** rather than deleting it. The customer it created is kept if jobs still point to it.
- Reverting a recorded payment or a provisional allocation removes that record.
- An entry can only be reverted once, and a revert can't itself be reverted.
- Reverting a submitted feature request marks it **declined**; reverting a comment removes it, unless more comments have been added since.

Entries live in `COSY_DATA` KV under `audit/<inverted-timestamp>-<random>`.

## Feature requests

**Studio → Requests** (`/studio/requests`, admins only) is the inbox for site ideas and bugs Claude submits. The nav link shows how many are **New**. No email is sent; the badge is the only alert. Each request has a title, the problem, the proposal, area, kind and priority. Admins move it through New → Triaged → Planned → In progress → Done (or Declined) with an optional note, and can add comments that Claude reads back through `list_feature_requests`. Requests are never deleted. They live in `COSY_DATA` KV as `feature-requests-v1.json`.

## Auto-email hold (guest bookings)

Changing a guest booking's dates or status, or recording a payment on it, sets an **auto-email hold**. Until someone clicks **Clear hold** on the booking in the Studio, the daily cron and payment-triggered emails skip that booking. That way a change Claude made can't indirectly trigger a balance reminder or confirmation email. Cancelled guest bookings never get automatic emails.

## Deploy

The order matters: the MCP Worker binds to the site Worker.

```sh
# 1. Main site (API, audit page, guards)
npm test
npm run deploy                     # astro build && wrangler deploy

# 2. MCP Worker
cd mcp
npm install
npm run typecheck && npm test
npm run deploy                     # wrangler deploy -c wrangler.jsonc
```

The MCP Worker uses:

- KV `OAUTH_KV` (`cosy-studio-mcp-oauth`) for OAuth clients, grants and tokens. Grant props, including the API key, are encrypted with the token.
- The `COSY_API` Service Binding to `cosy-canvas-site`.
- The `CONSENT_LIMITER` rate limiter.
- A daily cron that purges expired OAuth grants.

It needs no secrets of its own. `ISSUER` and `MCP_SERVER_URL` in `mcp/wrangler.jsonc` must exactly match the URL Claude connects to.

Pass `-c wrangler.jsonc` (the npm scripts do this). Otherwise Wrangler may pick up the main site's generated `.wrangler/deploy/config.json`.

### Local development

```sh
cp mcp/.dev.vars.example mcp/.dev.vars    # ISSUER/MCP_SERVER_URL on http://localhost:8788
cd mcp && npm run dev -- --port 8788
```

The consent page needs the main site running locally as `cosy-canvas-site` for the Service Binding to connect. The OAuth cookies are `__Host-` cookies, so a browser only keeps them over HTTPS. Use the tests (`npm test`) to exercise the full OAuth flow locally.

## Tests

`npm test` at the repo root runs both suites:

| File | Covers |
| --- | --- |
| `tests/auth.test.ts` | missing/bad/revoked keys, rotation, read vs write scope, rate limits |
| `tests/no-delete.test.ts` | no DELETE/PUT exports, 405s, cancel = status change, counts never drop, notes only append |
| `tests/no-notification.test.ts` | no email/Stripe/Meta/fetch from any write; guard blocks; cron skips held and cancelled bookings |
| `tests/validation.test.ts` | unknown and forbidden fields, query params, types, ranges, record-specific rules |
| `tests/endpoints.test.ts` | every endpoint's behaviour |
| `tests/audit.test.ts` | entries, failed saves, revert, conflicts, admin-only revert route |
| `tests/mcp-schema-parity.test.ts` | MCP tool schemas match the API schemas |
| `tests/ops-capacity.test.ts` | capacity maths (was `scripts/test-ops-capacity.ts`) |
| `tests/feature-requests.test.ts` | submit, list, comment, status is Studio-only, audit and revert, Studio triage endpoint |
| `mcp/test/tools.test.ts` | 15 tools, annotations, scope filtering, tool → API mapping, errors |
| `mcp/test/oauth-flow.test.ts` | registration, consent with a pasted key, token exchange, MCP tools/list and tools/call, revoke |
