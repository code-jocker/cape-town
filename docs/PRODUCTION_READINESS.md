# Production readiness plan

This checklist describes the controls required before Cape Town K Hotel is opened to real customer traffic. A green deployment or passing test suite is not, by itself, a production certification.

## Current architecture
- Firebase Hosting serves the static frontend from `public/`.
- Render runs the Express and Socket.IO API.
- MongoDB Atlas is the system of record.
- Cloudinary is the durable store for menu images.
- This is a single-business installation; do not share one database across unrelated hotels without a separately reviewed tenant-isolation design.

## P0 release gates
### Money, orders and data integrity
- [ ] Verify server-side totals for options, promos, tax and service charge.
- [ ] Verify idempotency, promo limits, stock decrement/restoration and payment updates under concurrent requests.
- [ ] Reconcile payment records against cash, card terminal and provider statements daily.
- [ ] Keep MoMo staff-entered until provider settlement, webhook signatures, replay protection and refunds are implemented.
- [ ] Test MongoDB replica-set transactions against production Atlas.

### Security and access control
- [ ] Keep JWT and table-token secrets separate, random and at least 32 characters.
- [ ] Keep CORS restricted to the production origins.
- [ ] Verify Secure, HTTP-only, SameSite=None cookies for cross-origin auth.
- [ ] Test manager, chef and waiter role boundaries, logout, expiry and disabled accounts.
- [ ] Rate-limit login, orders, requests and uploads; use shared storage before multiple API instances.
- [ ] Review request validation, CSP, trusted-origin enforcement, upload validation and dependency advisories.
- [ ] Never log credentials, JWTs, table tokens or payment secrets.

### Durable storage and recovery
- [ ] Use a least-privilege Atlas user and restricted network access.
- [ ] Enable encrypted automated Atlas backups and perform a restore drill.
- [ ] Verify Cloudinary upload, thumbnail delivery and persistence after a Render redeploy.
- [ ] Never rely on Render's ephemeral filesystem for customer images or business records.

## P1 reliability and operations
- [ ] Monitor `/health`, `/health/ready`, API latency, errors, MongoDB, upload failures and order backlog.
- [ ] Verify Socket.IO reconnects after mobile network changes and server restarts.
- [ ] Ensure background jobs are single-run safe when multiple instances are deployed.
- [ ] Add request IDs to support workflows and define audit-log retention.
- [ ] Use an always-on Render plan for realtime ordering; free instances may sleep.
- [ ] Test graceful shutdown, rollback and post-deploy smoke tests.

## Customer and staff workflows
- [ ] Test QR scans on Android and iPhone, old and regenerated codes, slow networks and offline recovery.
- [ ] Test menu images, cart persistence, double taps, refresh and interrupted order submission.
- [ ] Test kitchen, waiter and manager transitions on phones and desktop.
- [ ] Reconcile bills, partial payments/refunds, receipts and end-of-day reports.
- [ ] Verify accessibility, keyboard operation, contrast, labels and error states.

## Delivery and quality
- [ ] Require lint and integration tests on every pull request.
- [ ] Add concurrency tests for idempotency, stock and payments.
- [ ] Add browser end-to-end coverage for login, QR menu, order submission and manager workflows.
- [ ] Resolve critical/high dependency vulnerabilities or document accepted exceptions.
- [ ] Deploy backend and frontend from reviewed commits and maintain rollback procedures.

## Render environment variables
Required:
- `NODE_ENV=production`
- `BASE_URL=https://cape-town-backend.onrender.com`
- `FRONTEND_URL=https://digital-menu-scan.web.app`
- `MONGODB_URI`
- distinct `JWT_SECRET` and `TABLE_TOKEN_SECRET`
- `CORS_ORIGIN=https://digital-menu-scan.web.app,https://digital-menu-scan.firebaseapp.com`
- `CLOUDINARY_URL` (preferred), or all three `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`

Set Cloudinary credentials in Render's Environment page; do not commit or paste them into chat. The application accepts `CLOUDINARY_URL=cloudinary://API_KEY:API_SECRET@CLOUD_NAME` or the three separate values.

## Post-deploy verification
Run `npm ci`, `npm test`, `npm run lint`, then `npm run smoke:production`. The smoke test is read-only and checks liveness/readiness, public menu, Firebase pages and QR PDF routing.

## Health endpoints
- `GET /health`: process liveness.
- `GET /health/ready`: returns HTTP 200 only when MongoDB and durable Cloudinary image storage are configured; otherwise HTTP 503 with per-check status.

## Known production gaps
MoMo is not provider-settled. Atlas backup/restore, concurrency, shared rate limiting, full end-to-end browser coverage and dependency remediation still require operational verification. Menu images must be assigned to the correct catalog items and tested after upload.

Do not announce production readiness until every P0 gate is complete, P1 risks have owners and deadlines, a restore drill has passed, and the owner has signed off on payment and cash-handling procedures.


## Implemented in the remaining-operations feature branch
- Ingredient catalogue with units, current stock, reorder levels and weighted-average cost.
- Supplier records and purchase orders with partial receiving; receipt updates ingredient stock, cost and movement ledger in a MongoDB transaction.
- Ingredient stock adjustments, wastage, low-stock view, stock movement history and physical stocktake.
- Menu-item recipe definitions and immutable recipe snapshots on order lines.
- Recipe ingredient consumption is performed in the same MongoDB transaction as tracked menu-item stock when an order is accepted; eligible cancellation restores both and writes reversal movements.
- Manager inventory UI is available under Inventory & purchasing, including ingredients, suppliers, purchases, movements, low-stock and recipe configuration.
- Integration coverage added for inventory permissions, purchase receiving, wastage, stocktake, and recipe consumption/restoration.

## Remaining release blockers after this implementation
- Recipe units are currently explicit catalog units and recipe quantities; no automatic dimensional conversion (for example kg to g) is performed. Configure recipes in the ingredient's exact stored unit until unit conversion is implemented and tested.
- Purchase order creation UI currently creates a simple single-line order; multi-line purchase APIs are supported but the manager UI needs a proper line-item editor and receipt discrepancy workflow.
- Supplier spend, inventory valuation and purchase/stocktake CSV exports remain to be implemented.
- Payment reconciliation, partial payments/refunds and provider-confirmed MoMo integration remain release blockers. Manual MoMo must not be represented as provider-settled.
- Printer hardware routing, shift handover, chef workload analytics, persistent offline action queue, and full browser E2E coverage remain.
- Backup/restore drill, production Atlas transaction verification, Cloudinary persistence after redeploy, and dependency vulnerability remediation require operational evidence.
- Do not declare production-ready until these release blockers are resolved and the operator signs off.
