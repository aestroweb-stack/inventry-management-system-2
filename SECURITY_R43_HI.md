# MYRAA R43 — Motion & security hardening

Base: user-provided GitHub ZIP `inventry-management-system-2-main(1).zip`, commit b1911bdaac6b7f03d89bb3d38a3f40ef19744f27 (R42 Factory Actions).

## Deploy safely
Take an off-volume, restorable backup of the identity database, seller databases and media first. The patch introduces no database schema migration. Do not change DATABASE_URL or move production data. Apply to the matching clean Git checkout; never force push. Old 12-hour backend cookies are intentionally rejected, so existing sessions may require one refresh/sign-in. Logout revokes all MYRAA sessions for that account; a still-valid upstream Clerk session may re-exchange until Clerk sign-out completes.

## Controls and findings
| Finding in R42 | R43 change | Evidence / remaining work |
|---|---|---|
| Signed cookie valid for 12 hours although Clerk cookie browser Max-Age is 15 minutes | sign actual 15-minute token and reject old long-lived bound tokens | targeted mocked-Clerk test; actual provider login pending |
| Clerk logout only deleted browser cookie; workspace logout used detached user | persist token_version rotation in root identity DB | replay test passed |
| Origin compared hostname only | exact scheme/host/port; reject cross-site browser mutations | targeted test passed; external TLS/proxy pending |
| No uniform header envelope or request size guard | no-store for APIs/private photos; nosniff; SAMEORIGIN (Factory same-origin iframe); HSTS on HTTPS/Railway; 96 MiB envelope with existing route-specific limits | targeted test passed; no strict CSP yet because legacy inline handlers and Clerk SDK need migration |
| Sign-in exchange has no local throttle | bounded per-process peer rate limiter (30/min; max 4096 peers) | unit test passed; shared proxy IPs and multi-replica behavior need monitoring; not distributed DDoS protection |
| Unbounded bulk/order file reads; compressed spreadsheets not preflighted centrally | 12 MiB input, ZIP entry and expanded size limits, overflow handling | targeted test passed; no malware scanner or comprehensive XLS/CSV resource audit |
| SQLite ignores FOR UPDATE on order dispatch | BEGIN IMMEDIATE before reading pending rows | sequential smoke passed; concurrency load test pending |
| Empty Factory record deletion was not covered by recovery middleware | recovery snapshot before /api/factory/delete-empty | existing recovery tests passed; ordinary versioned Factory PUT edits remain outside this specific snapshot hook |
| Stock count and reorder Excel text cells could become formulas | force string cell type | existing Factory exporter already uses string cells; additional Excel regression recommended |

The supplied security playbook stresses server-owned authorization, keeping secrets server-side, replay prevention, HTTPS, recovery and truthful limits. Existing seller-local database boundaries, server-generated transfer quantities and revision checks are preserved. Client animation and minification are not security boundaries. Android integrity, payment and rewards are not part of this browser/PWA inventory architecture. No claim of protection against all attacks or copying.

## Railway application console
Run after R43 deployment, from the application service (not Postgres). The seller ID 1 was identified in the earlier conversation; replace if testing a different account.

```
cd /app/backend
/app/.venv/bin/python security_verify_r43.py --seller-id 1
```

This checks current running local API using anonymous GETs, auth configuration presence (never values), header and release state, dependencies, volume paths, SQLite quick_check/schema, selected seller negative-stock and internal-ID checks, and a limited literal secret scan. Does not create, modify, delete, or send business data. Do not share keys, cookies, DATABASE_URL, full database or `.env`.

```
cd /app/backend
/app/.venv/bin/python security_smoke_r43.py
```

This imports the actual deployed source in a standalone process, discards inherited production settings, uses a temporary identity DB + two temporary seller DBs and deletes the temporary storage on exit. It tests sign-in cookie boundary using synthetic identities (not actual Clerk OAuth), product CRUD subset, stock adjustment/stale rejection, order import/dispatch/replay, purchase invoice, Excel/QR/barcode, packing group, Factory production/transfer/replay, attachments, and authenticated read routes. This is not live business record mutation. Output stops at first failure. Run separately from any ongoing production task; a CPU/memory-constrained Railway service may prefer a staging instance. Never point this smoke test at the production DB.

```
/app/.venv/bin/python -m pip check
```

This is dependency compatibility only, not a CVE scan. For CVEs use a separate CI runner with network access and a maintained scanner (pip-audit, OS/container vulnerability scanner), and verify public HTTPS, Clerk production token issuer/authorized parties, cross-account tests and actual browser workflows on a test seller. Rotate secrets using controlled procedures, not blindly. Test backup restore away from production. Reticle full authenticated testing not performed.

## Motion
Shared motion CSS/JS loads in app, Factory iframe, sign-in and landing. Uses press feedback, focus, heading state transitions, icon motion, short easing and actual success/error feedback. No table-row reanimation on every search, no new framework, no loader on every click. Honors prefers-reduced-motion. UI remains fully usable without JavaScript animation. Local isolated Chromium fixture tested at 320/390/430/768/1024/1440px with normal and reduced motion.

## Local results
- 49 pytest cases passed: Clerk (provider mocked), HTTP hardening, SQLite isolation, recovery, Factory production/duplicate transfer and exports. This suite includes inherited Clerk regression tests collected twice. Three older Factory fixtures were updated to omit the read-only `catalog` response field when submitting Save, matching the real client; server validation unchanged.
- 46 actual ASGI smoke checks passed with an import-only local stub for unavailable `python-barcode`, with barcode route explicitly skipped. The delivered script has no stub and exercises the actual barcode route on Railway. Full local run of delivered smoke was blocked by missing `python-barcode` (installation unavailable here).
- 12 isolated browser motion combinations passed. No full live authenticated browser or Reticle verification, no public TLS scan, no live Clerk credential verification or CVE audit, no full concurrency stress test. No 100% security guarantee.
