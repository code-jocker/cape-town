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
