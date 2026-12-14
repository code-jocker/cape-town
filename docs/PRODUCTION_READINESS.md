# Production readiness plan

This checklist describes the controls required before Cape Town K Hotel is opened to real customer traffic. A green deployment or passing test suite is not, by itself, a production certification.

## Current architecture

- Firebase Hosting serves the static frontend from `public/`.
- Render runs the Express and Socket.IO API.
- MongoDB Atlas is the system of record.
- Cloudinary is the intended durable store for menu images.
- The application is a single-business installation. Do not share one database across unrelated hotels without a separately reviewed tenant-isolation design.

## Release gates

A release is eligible for production only when all critical gates below are verified.

### P0 — money, orders and data integrity

- [ ] Verify all order totals are computed server-side, including options, promos, tax and service charge.
- [ ] Verify idempotency under concurrent duplicate submissions, not only sequential retries.
- [ ] Verify promo usage limits cannot be exceeded by concurrent requests.
- [ ] Verify stock decrement and restoration under concurrent acceptance/cancellation.
- [ ] Verify payment creation, order payment state and session totals commit or roll back together.
- [ ] Reconcile payment records against cash, card terminal and provider statements daily.
- [ ] Keep payment methods marked as staff-recorded until provider confirmation exists.
- [ ] Add provider-specific MoMo integration only after credentials, webhook signature verification, replay protection and refund handling are available.
- [ ] Test MongoDB replica-set transactions in the actual Atlas production database.

### P0 — security and access control

- [ ] Keep production JWT and table-token secrets separate, random and at least 32 characters.
- [ ] Keep CORS restricted to the exact production origins.
- [ ] Confirm staff cookies are Secure, HTTP-only and SameSite=None for the cross-origin frontend/API deployment.
- [ ] Confirm logout, expiry, disabled accounts and password changes invalidate sessions according to policy.
- [ ] Test every API role boundary for manager, chef and waiter.
- [ ] Rate-limit login, public order creation, service requests and upload endpoints.
- [ ] Use a shared rate-limit store before running multiple API instances.
- [ ] Validate all request bodies and identifiers; never trust client prices, totals, role claims or stock values.
- [ ] Review CSP, trusted-origin enforcement, upload validation and dependency advisories.
- [ ] Avoid logging passwords, JWTs, table tokens, payment secrets or full customer session identifiers.

### P0 — durable data and recovery

- [ ] Use a dedicated least-privilege MongoDB Atlas database user.
- [ ] Restrict Atlas network access to the deployment environment where feasible.
- [ ] Enable automated encrypted Atlas backups with an appropriate retention window.
- [ ] Document recovery point and recovery time objectives.
- [ ] Perform and record a restore drill into a separate database before go-live.
- [ ] Verify Cloudinary credentials and test upload, thumbnail delivery and persistence after a Render redeploy.
- [ ] Never rely on Render's ephemeral filesystem for customer images or business records.

### P1 — operations and reliability

- [ ] Configure uptime checks for `/health` and readiness checks for `/health/ready`.
- [ ] Alert on API errors, latency, MongoDB disconnections, failed uploads, order backlog and resource exhaustion.
- [ ] Confirm Socket.IO reconnects after mobile network changes and server restarts.
- [ ] Ensure background jobs do not run more than once when multiple API instances are deployed.
- [ ] Add request correlation IDs to support tickets and logs.
- [ ] Test graceful shutdown during active requests and deploys.
- [ ] Set production retention and access policies for audit logs.
- [ ] Use an always-on Render plan for realtime service expectations; free services may sleep and introduce cold-start delays.

### P1 — customer and staff workflows

- [ ] Test QR scan on Android and iPhone, including old printed codes and regenerated codes.
- [ ] Test menu loading on slow mobile networks, broken images, empty categories and unavailable items.
- [ ] Test cart persistence, double taps, refresh, browser back and interrupted order submission.
- [ ] Test kitchen, waiter and manager order transitions on phones and desktop.
- [ ] Test session bills, split/partial payment policy, refunds and end-of-day reconciliation.
- [ ] Test stock adjustment history and low-stock visibility.
- [ ] Test receipt and report totals against source orders and payment records.
- [ ] Verify keyboard accessibility, screen-reader labels, contrast, loading states and useful error messages.

### P1 — delivery and quality

- [ ] Require lint and integration tests on every pull request.
- [ ] Add concurrency tests for idempotency, stock and payments.
- [ ] Add frontend end-to-end smoke tests for login, QR menu, order submission and manager workflows.
- [ ] Run dependency and secret scanning; resolve critical/high vulnerabilities or document an accepted exception.
- [ ] Deploy backend and frontend from the same reviewed commit.
- [ ] Run post-deploy smoke tests against production without creating real charges or destructive data.
- [ ] Maintain a rollback procedure for both Render and Firebase.
- [ ] Keep environment variables and deployment instructions accurate.

## Environment variables

Required on Render:
- `NODE_ENV=production`
- `BASE_URL=https://cape-town-backend.onrender.com`
- `FRONTEND_URL=https://digital-menu-scan.web.app`
- `MONGODB_URI` for the dedicated production database
- `JWT_SECRET` and `TABLE_TOKEN_SECRET`, distinct random values of at least 32 characters
- `CORS_ORIGIN=https://digital-menu-scan.web.app,https://digital-menu-scan.firebaseapp.com`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` for durable image uploads

Never commit production secrets or paste them into issue reports or chat.

## Post-deploy smoke test

Run the read-only production checks from a trusted shell after each release:

\`\`\`bash
npm ci
npm run smoke:production
\`\`\`

The smoke test verifies API liveness/readiness, the public menu API, Firebase login/manager/customer pages, and the QR PDF redirect. The QR PDF check expects either a protected 401 response from Render or a successful PDF response; it does not create orders or payments.

## Health endpoints

- `GET /health`: process liveness. It remains lightweight for Render's process health check.
- `GET /health/ready`: reports database readiness and whether durable image storage is configured. A missing image store is reported as degraded; a disconnected database returns HTTP 503.

## Current known limitations

The repository currently records MoMo as a staff-entered payment method; it is not proof of provider settlement. Cloudinary must be configured before new production uploads can be stored durably. Backup retention and restore drills, shared rate limiting for multi-instance deployments, full concurrency testing, end-to-end browser coverage and dependency remediation still require operational verification.

## Go-live decision

Do not announce production readiness until every P0 gate is complete, the P1 risks have owners and deadlines, a restore drill has passed, and the owner has signed off on payment and cash-handling procedures.
