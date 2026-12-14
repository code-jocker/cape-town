# Production deployment and business isolation

Cape Town is designed for one isolated installation per business. Each business gets its own application deployment, MongoDB database, secrets, domain, uploaded-media storage and backups. Do not introduce shared multi-tenant data without a separately reviewed tenant-isolation design.

## Hosting layout

- **Firebase Hosting** serves the static web interface from the repository's `public/` directory.
- **Render Web Service** runs the Node.js Express API and Socket.IO server from the repository root.
- **MongoDB Atlas** stores application data in the business-specific database.
- Cloudinary is supported for durable uploaded menu images. Configure all three CLOUDINARY_* variables before uploading production images. Without them, the API falls back to local files, which are ephemeral on Render.

The Firebase client uses `https://cape-town-backend.onrender.com` as its API and Socket.IO origin. If the Render service URL changes, update `API_BASE_URL` in `public/shared/api.js` and `server/app.js` CSP, then redeploy both services.

## Render service

- Runtime: Node.js
- Build command: `npm ci`
- Start command: `npm start`
- Health endpoint: `/health`
- Branch: `main`

Set these environment variables in the Render Dashboard (never commit secrets):
- `NODE_ENV=production`
- `BASE_URL=https://cape-town-backend.onrender.com` (API origin)\n- `FRONTEND_URL=https://digital-menu-scan.web.app` (optional override; this is the production default)
- `MONGODB_URI`: Atlas connection string for the business database
- `JWT_SECRET` and `TABLE_TOKEN_SECRET`: different random values, each at least 32 characters
- `JWT_EXPIRES=7d`
- `CORS_ORIGIN=https://digital-menu-scan.web.app,https://digital-menu-scan.firebaseapp.com`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`: required for durable menu-image storage; create these in Cloudinary and keep the secret only in Render.\n- `UPLOAD_DIR=public/uploads` (development fallback only; Render local files are not durable)

The auth cookie is HTTP-only, Secure and SameSite=None for cross-origin Firebase-to-Render requests. CORS must remain an explicit allowlist.

## Firebase Hosting

The repository includes `firebase.json` and a GitHub Actions workflow. Configure the GitHub repository secret `FIREBASE_SERVICE_ACCOUNT_DIGITAL_MENU_SCAN` with a service-account JSON key authorized for Firebase project `digital-menu-scan`. The workflow deploys the `public/` directory on pushes to `main` and creates preview channels for pull requests.

## Go-live safeguards

- Restrict Atlas network access to the deployment environment where possible; use a dedicated least-privilege database user.
- Confirm Cloudinary is configured and test image upload, thumbnail display, and image persistence after a Render redeploy.
- Configure encrypted database backups and perform a restore test.
- Configure uptime, error-rate, database and resource alerts.
- Verify HTTPS, cross-origin cookies, CORS, rate limits and Socket.IO reconnect behaviour.
- Staff-recorded MoMo entries are not provider-confirmed payments until a payment-provider integration and webhook verification are implemented.
- Test order lifecycle, settlement and stock restoration with real staff workflows before opening to customers.

## Current limitations

The app still needs durable object storage, a distributed rate-limit store for multi-instance deployments, robust payment reconciliation/refunds, and end-to-end operational verification. A Render free service may sleep when idle; this is unsuitable for latency-sensitive always-on realtime operations.
