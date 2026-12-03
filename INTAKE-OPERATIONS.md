# Website intake

Public `POST /api/leads` requires a question, an email or phone, and explicit consent (`consent: true`, `consentVersion: "2026-12-03"`). INN is optional; when supplied it must be valid. A request without an INN does not trigger company research. Each submission has its own receipt; UUID submission keys make unchanged retries idempotent. The endpoint returns only a receipt, never a client record. New requests must be committed to PostgreSQL before success is reported.

`/leads.html`, `/leads`, `/crm-demo`, `/demo/aluminstar`, `/analytics.html`, `/api/analytics` and lead-reading APIs require HTTPS Basic authentication. Configure `BX_ADMIN_USER` and `BX_ADMIN_PASSWORD` (at least 20 characters) in Render secrets. Missing credentials deny all access. Do not put credentials in this repository or URLs.

Notifications require `SMTP_HOST`, `SMTP_PORT` (465 for implicit TLS or 587 for STARTTLS), `SMTP_USER`, `SMTP_PASSWORD`, and `LEAD_NOTIFY_TO`. Use only the owner-approved mailbox. Missing configuration leaves notifications pending in PostgreSQL. Configure secrets directly in Render, never in chat or source files.

The durable queue checks every 30 seconds, uses database row locks, and retries failures up to eight attempts. The private card displays delivery state. `sent` means the SMTP server accepted the message; verify inbox receipt separately. A crash between SMTP acceptance and the database commit can cause a repeated notification with the same Message-ID.

Validation: `node test-intake.cjs` covers authorization, encoded paths, private data isolation, contact persistence, retry idempotency, storage failure and notification retries with simulated dependencies. After deployment, check public pages and forms, anonymous 401 responses on private routes, authenticated access, saved contact/question, and actual inbox delivery. Keep test inquiries clearly labelled as internal BX tests.

The web service and PostgreSQL database have separate Render plans. Paid web compute does not remove free database expiry. Retain a paid database and backups before relying on this intake for client work.

## Company and market pilot — 1 December 2026

The public entry is `/company-check.html`. Any valid Russian company or sole-proprietor INN can be submitted. This means all-industry intake, not guaranteed coverage or equal analytical depth in every industry. Every reported number carries its entity, source, unit and reporting year. Missing, disputed and timed-out evidence must not become zero. HTML tables with unclear ownership, units or annual periods are excluded.

`POST /api/research-jobs` creates a bounded asynchronous job; poll the returned ID. Jobs expire 30 minutes after completion and disappear on restart. At most two jobs run and ten wait in this single instance; hourly limits are 40 submissions per ephemeral client hint and 160 globally. The legacy research endpoint and post-intake enrichment share this queue. A full research queue does not discard an already saved lead. Source fetches have time and response-size limits; public evidence is cached briefly, user-supplied market context is not shared in the company cache.

Competitor candidates and revenue peers are different outputs. Manual comparison accepts at most five INNs. A revenue peer needs verified entity identity, a common annual reporting period, RUB units and comparable declared activity; the initial scale band is 0.5–2 times revenue. Location/group scope does not inherit legal-entity financials. Changes in competitors require observations over time and currently show `no_baseline`.

The API-ФНС, 2GIS and historical Wordstat adapters remain inactive without configured credentials, explicit enablement and reuse permissions. No subscription is bought by this release. See `MARKET-SOURCES.md` for the precise configuration and limits. `/api/market-capabilities` exposes statuses, never keys. `/api/market-regions` returns the official Wordstat region catalog only when the source is enabled; the page displays the selector when available. Geographic labels never silently become provider region IDs.

The expert CTA attaches only a server-held report with matching INN. If the job expired, the contact still works, while no report is fabricated. Test intake routes only with mocks unless an actual owner-approved test notification is intended.

## First-party traffic counters

`public/traffic.js` counts visible page opens, approximate browser sessions and steps in the research/contact flow. No INN, contact, IP, query string or referrer is stored by this counter. A session is a tab-local browser estimate with a 30-minute inactivity window, not a unique person. Blocking scripts or network requests and browser limitations can reduce coverage; events are not a fraud-proof measure of human traffic.

Use `/company-check.html?bx_test=1` for owner testing. The test marker persists in that tab and follows the contact transition; `?bx_test=0` clears it. The private analytics page excludes tests by default and can include them explicitly. A server-confirmed `lead_created` event cannot be submitted by the public browser event API.

Daily aggregates and first-measurement time are stored in the existing PostgreSQL database, using Moscow dates. No historical visits are backfilled. If storage is unavailable, the panel explicitly reports temporary memory and its reduced coverage. Current-day numbers are partial. There is no new external analytics subscription.

Validation for this release: `node --test test-company-intel.cjs test-market-intel.cjs test-research-jobs.cjs test-traffic.cjs`, `node test-intake.cjs`, and `node test-work-mail.cjs`. External providers are mocked in these tests. Browser QA must also verify the partial-data state and report-to-contact transfer without sending a real message.

## Organic search and editorial radar — 3 December 2026

`/intelligence` and its articles, the three owner-problem pages in `/solutions/`, and `/privacy` now return full server-rendered HTML. Article dates, canonical URLs, social metadata, structured data, sitemap and RSS reflect approved content. Unknown public routes return HTTP 404. Demonstration pages are not search landing pages. Requests on the alternate public Render hostname redirect to the canonical domain; private and API paths retain their existing handling.

`/radar`, `/radar.html` and `/api/demand-radar` use the same administrator authentication as the lead panel. The panel separates measured demand from editorial hypotheses and shows the latest source check and saved schedule. `content/automation.json` records the configured cadence, not proof that a future run has completed. `ORGANIC-RADAR.md` specifies research, validation and publication. Source availability and missing measurements must remain explicit.

The form records consent purpose, version and server time. Its attribution is a browser-reported category, approved landing path and bounded campaign label, not verified visitor identity. Daily source counters store categories only, without raw referrer, query string or client contact. Attribution can be absent or blocked. Lead records remain private. The privacy page describes current processing; full legal entity and regulatory review remain separate work for the owner's lawyers.

Validation also includes `node --test test-demand-engine.cjs test-source-analytics.cjs`. Test inquiries must use simulated dependencies; do not generate live mail merely to check a page release.
