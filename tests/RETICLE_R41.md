# MYRAA R41 — Reticle verification guide (development / staging only)
Source: https://github.com/reticlehq/reticle (README quick start and commands).

Reticle was requested but could not be installed in the patch-building environment: npm registry DNS returned EAI_AGAIN. No Reticle pass is claimed. Do not install browser instrumentation in the production Railway service. Use a separate staging service/database, test Clerk account and synthetic products; no real inventory or personal data. Never paste tokens/passwords into the agent, screenshots or flow files.

On a workstation with Node 20.11+ and npm access, open the local Git project and start the app with its normal development procedure. Use:

```powershell
node -v
npx @reticlehq/server --help
npx @reticlehq/server init --dry-run
npx @reticlehq/server doctor
npx @reticlehq/server open http://localhost:8080/app/
```

Adjust the URL/port to your running staging app. The framework-neutral static frontend may require manual SDK/MCP wiring; do not run init without reviewing its dry-run changes. For Codex, install the MCP integration following upstream docs. Test with a dedicated account. The initial anonymous smoke check (`npx @reticlehq/server`) can only check through the sign-in page if it redirects, not prove authenticated features.

Verify these journeys with actual UI, network requests, saved records, reloads and evidence; save passing journeys as flows before replaying them:

- Sign in (manual Clerk auth); delayed profile photo and failed image; refresh, direct profile route, sign out and different seller sign in. No placeholder identity flash or cross-seller data.
- Dashboard / Reorder: desktop, phone, tablet, light/dark; empty, error, 1/6/7+ rows, search and pagination, export matching records.
- Products: create and update a test product, sizes, stock, image and SKU; verify reload, search and exact records; archive/restore.
- Scan / Recount, visual product search, bulk stock count: validate success, no-result and failed upload cases.
- Process Orders, packing picklist, reorder, alerts: use fixture orders, check SKU mapping, quantities, no duplicate dispatch; verify backend records.
- Purchase/return invoices: create fixture, record receipt, date totals, file preview, download and reload.
- Factory: all nine modules, search by SKU/name/party, date and paging, individual XLSX scope/status, complete design one-sheet export, complete Overview multi-sheet export, repeat batches, transfer exactly once to isolated demo SKU; check size counts and tenant isolation.
- History, labels, trash, seller profile, PWA and mobile menu: navigation, responsive layout, permissions, cancellation, error handling and persistence.

After saving authenticated flows in the staging environment:

```powershell
npx @reticlehq/server verify http://localhost:8080/app/
npx @reticlehq/server gate --since HEAD~1
npx @reticlehq/server report
```

Only `verified: yes` with the intended evidence is a pass. Unknown, sign-in-only, and untested flows are not passes. Full authenticated Reticle run is outstanding. Do not run stock-changing flows against live business data.
