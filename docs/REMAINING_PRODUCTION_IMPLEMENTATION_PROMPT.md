# Cape Town K Hotel — Remaining Production Readiness Implementation Prompt

You are the senior full-stack engineer responsible for completing the existing Cape Town K Hotel QR ordering and restaurant operations system. Work directly in this repository. Do not replace the architecture or rewrite working modules without evidence.

## Existing architecture and deployment
- GitHub: code-jocker/cape-town; integrate through reviewed pull requests into main.
- Frontend: static HTML/CSS/JavaScript in public/, hosted on Firebase Hosting.
- Backend: Express + Socket.IO in server/, hosted on Render.
- Database: MongoDB Atlas using Mongoose.
- Durable menu image storage: Cloudinary.
- Public frontend: https://digital-menu-scan.web.app
- API: https://cape-town-backend.onrender.com
- Single hotel installation. Do not add multi-tenant complexity or mix unrelated businesses into the same database.
- Existing customer QR ordering, table tokens, cart, order tracking, payment capture, manager dashboard, kitchen/bar/dessert KDS, feedback, reports, audit logs, Cloudinary menu uploads and Firebase rewrites must remain compatible.

## Mandatory engineering rules
1. Audit actual source, routes, models, tests and deployment configuration before changing code. Never assume a feature exists from its label.
2. Preserve API contracts unless a backward-compatible migration and frontend update are included.
3. All money, totals, discounts, stock, payment state and permissions are server-authoritative.
4. Use MongoDB transactions for multi-document stock, purchase, payment and order mutations. Production transactions require an Atlas replica set.
5. Make every externally retriable mutation idempotent. Prevent double stock consumption, duplicate refunds, duplicate purchase receipts and duplicate payment capture.
6. Use atomic conditional updates / optimistic concurrency for inventory and order state.
7. Never store secrets in source control or logs. Never ask the owner to paste secrets into chat. Configure credentials through Render environment variables.
8. Validate every request with Zod, enforce role permissions on the server, audit sensitive actions, and return safe actionable errors.
9. Keep mobile-first accessible layouts, keyboard support, readable contrast, large touch targets, loading/empty/error states and bottom navigation.
10. Do not mark a feature done until tests cover normal, invalid, permission-denied, concurrency, retry and rollback cases.
11. Never claim a deployment or external provider configuration succeeded unless the platform reports success and a live check confirms it.
12. Do not run destructive migrations or mass edits without a backup, dry-run, reversible migration and documented operator approval.

## Workstream A — Ingredient inventory and recipes (P0)
- Finish ingredient catalogue: unique names/SKUs, units, active/inactive, on-hand quantity, reorder level, weighted average unit cost, supplier references.
- Recipe/BOM editor per menu item with ingredient quantities and explicit unit compatibility. Validate duplicate ingredients, zero/negative quantities and incompatible units.
- Snapshot recipe requirements onto each order line at order creation so later recipe edits do not change historic orders.
- On order acceptance, consume recipe ingredients and legacy menu-item stock atomically in one transaction. On eligible cancellation, restore both exactly once.
- Reject acceptance if any ingredient is insufficient; do not leave order status or any stock partially changed.
- Prevent duplicate acceptance, duplicate cancellation restoration and concurrent overselling.
- Record immutable ingredient movements: opening, purchase, adjustment, wastage, recipe consumption, recipe restoration and stocktake. Each movement includes before/after, quantity, unit, cost, reference, actor and timestamp.
- Low-stock and out-of-stock views; low-stock alerts; manual adjustment with reason; wastage entry with reason; physical stocktake with variance report.
- Inventory valuation report using weighted average cost; distinguish physical quantity from available quantity reserved for accepted orders.
- Import/export CSV with preview, row-level validation, duplicate detection and safe commit.

## Workstream B — Suppliers and purchasing (P0)
- Supplier CRUD, contact details, active status, notes and supplier history.
- Purchase orders with unique human-readable number, supplier, line quantities, units, unit costs, expected date, notes, creator and status.
- Draft → ordered → partially received → received / cancelled lifecycle.
- Receive partial deliveries, reject over-receipt, support damaged/rejected quantities and record delivery note/invoice references.
- Receiving must atomically update ingredient balances, weighted average cost, purchase line received quantities and movement ledger.
- Duplicate/retried receiving requests must not add stock twice. Add a stable receipt idempotency key and unique database constraint.
- Purchase order printable PDF/CSV and supplier spend report.
- Never allow a purchase order to be silently edited after receiving begins; use explicit amendment/audit workflow.

## Workstream C — Finance, payments and reconciliation (P0)
- Review every order total path: item price, option prices, discounts, promo usage limits, taxes, service charge, rounding and currency.
- Add immutable payment ledger with provider/reference, amount, method, state, actor, timestamps and idempotency key.
- Cash/card terminal/manual MoMo must be clearly distinguished from provider-confirmed electronic settlement.
- Keep MoMo marked manual/pending until a verified provider integration exists. Never mark provider-paid from a client redirect alone.
- Add partial payments only if fully modelled and tested; otherwise enforce exact outstanding balance.
- Refunds require manager authorization, reason, original payment reference and idempotency. Do not change historic order totals.
- Daily close: cash expected vs counted, card terminal totals, MoMo settlement, refunds, voids, discounts, tax/service charge and variance explanation.
- Add payment reconciliation workflow and exportable reports. Keep audit trail for every correction.
- Do not claim accounting or tax compliance without review by the hotel's accountant and applicable Rwanda requirements.

## Workstream D — Kitchen, bar and dessert operations (P1)
- Complete KDS station filters, independent item statuses, assignment, timers, pause/resume, urgent/VIP priority and allergen alerts.
- Add shift handover, station/chef workload, prep-time analytics, late ticket alerts and manager escalation.
- Add printer abstraction and station routing only after confirming actual printer hardware/protocol; provide browser print fallback.
- Keep socket events advisory; clients must recover from API state after reconnect.
- Offline behavior must never queue duplicate payments or stock mutations. Use durable idempotent outbox only for safe staff actions.

## Workstream E — Guest, waiter and manager experience (P1)
- Test QR scan to menu render on Android/iOS, slow network, expired/rotated token, reload, cart persistence and repeat submission.
- Optimize menu images with Cloudinary transformations, responsive srcsets, correct alt text, lazy loading and graceful fallback. Ensure uploaded assets survive Render deploys.
- Guest feedback: rating/comment submission constraints, duplicate prevention, manager filtering, date range, response/follow-up status and privacy-safe exports.
- Waiter floor view: table status, new order alerts, call-waiter requests, bill requests, service recovery and mobile bottom nav.
- Manager dashboard: sales, live orders, low stock, pending receipts, feedback ratings, reconciliation exceptions and staff performance.
- Responsive dark mode must persist, respect system preference and maintain accessible contrast.
- Every dashboard must provide loading, empty, error, offline and retry states.

## Workstream F — Security, resilience and observability (P0)
- Audit auth cookie flags, expiry, logout, disabled accounts, CORS allowlist, trusted-origin checks, CSP, CSRF exposure, rate limits and role boundaries.
- Ensure public table tokens are scoped, revocable, non-secret in logs and only permit that table's public data.
- Verify all upload validation and Cloudinary signatures; restrict file type, size, dimensions and remote URL import destinations.
- Add request correlation IDs, structured redacted logs, latency/error metrics and alerts for database, Cloudinary, payment and socket failures.
- Shared rate limiting if more than one backend instance is used.
- Graceful shutdown, transaction retry policy, socket reconnect, backup and restore drill.
- Verify Atlas backup schedule, retention, encryption and restore into a separate database. Document RPO/RTO.
- Verify Cloudinary backup/export and image delivery after Render deploy.
- Health readiness must accurately report database, Cloudinary and other critical dependencies. Liveness must remain distinct from readiness.

## Workstream G — Quality and release engineering (P0)
- CI: lint, unit tests, integration tests against replica-set MongoDB, dependency audit and frontend smoke/E2E.
- Browser E2E: login, menu CRUD, image upload, QR menu, cart, order submission, kitchen station flow, waiter service, payment, feedback, inventory purchase/receipt, recipe stock decrement/cancel restore, reports and logout.
- Concurrency tests: last unit of ingredient, duplicate acceptance, duplicate receiving, simultaneous stocktake/adjustment and duplicate payment.
- Add database migrations with version tracking, dry-run, rollback plan and backup gate.
- Resolve critical/high dependency advisories; document any unavoidable exception with package, CVE, exploitability and owner.
- Production smoke tests must distinguish liveness, readiness and feature-level checks; no false green when durable storage is missing.
- Deploy backend and frontend only from main after CI passes. Verify Render live deploy SHA, Firebase release, health endpoints, QR URL, customer menu, manager login and KDS.
- Keep rollback instructions and release notes for every production change.

## Required deliverables
1. Source implementation and tests for every workstream.
2. Updated docs/PRODUCTION_READINESS.md with a truthful checklist, known limitations, operator steps and acceptance evidence.
3. Database migration and rollback notes for schema changes.
4. Updated README and environment variable reference without secrets.
5. PRs grouped by safe release boundaries; merge only after required CI is green.
6. Deploy backend/frontend only after configuration and health checks pass.
7. Final report listing commits, PRs, CI runs, live deployment IDs, verified URLs, tests run, remaining risks and explicit owner actions.

## Release acceptance
Do not declare the platform production-ready while any P0 item is incomplete, the backup restore drill has not passed, ingredient consumption is not transactional and idempotent, payment reconciliation is unverified, or Cloudinary persistence has not been tested after redeploy. State exact evidence and remaining blockers rather than guessing.
