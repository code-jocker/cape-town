# Production deployment and business isolation

## Deployment model

Cape Town is designed to run as **one isolated installation per business**. A restaurant or hotel gets its own application deployment, MongoDB database, secrets, domain, uploaded-media bucket and backups. Another business can deploy its own independent copy from this repository.

This is intentionally not a shared multi-tenant SaaS deployment. Do not add a `businessId` tenant layer or share a database between businesses unless the product requirements change and a separate tenant-isolation design is reviewed.

Each business deployment should have:
- A separate MongoDB database (preferably a separate Atlas database user with least-privilege access).
- Unique `JWT_SECRET` and `TABLE_TOKEN_SECRET` values, each at least 32 random characters and never reused.
- Its own explicit `CORS_ORIGIN` allowlist and `BASE_URL`.
- Its own persistent media storage and backup schedule.
- Its own staff accounts, table QR tokens and operational data.

## Firebase deployment architecture

Firebase Hosting serves the public web assets; it does not run this Express process or provide a persistent Socket.IO server by itself. Keep the Express API and Socket.IO server on a Node-capable service such as Google Cloud Run. Use Firebase Hosting rewrites to route API, Socket.IO and upload requests to the Cloud Run service, or serve the whole Express app from Cloud Run behind a custom domain.

Recommended layout:
1. Firebase Hosting: HTTPS domain and static frontend assets.
2. Cloud Run: Node.js Express API and Socket.IO (WebSocket support enabled).
3. MongoDB Atlas: production database with backups and network access restrictions.
4. Google Cloud Storage or another object store: persistent menu image uploads.
5. Secret Manager: database URI, JWT secrets and other credentials.

The Cloud Run service must be configured with a minimum of one instance if always-on socket availability is required, appropriate request timeouts, health checks and enough instance capacity. Socket.IO clients must reconnect and refetch authoritative API state after reconnect.

Do not deploy the current local `public/uploads` directory as durable production storage. Container filesystems can be replaced during redeployments and scale-out. Implement and configure object storage before relying on uploaded images in production.

## Production environment

Required:
- `NODE_ENV=production`
- `PORT` supplied by the hosting platform
- `BASE_URL` set to the business's HTTPS URL
- `MONGODB_URI` for that business's production database
- `JWT_SECRET` and `TABLE_TOKEN_SECRET`: different random secrets, each at least 32 characters
- `CORS_ORIGIN`: explicit comma-separated HTTPS origins; wildcard is rejected in production
- `UPLOAD_DIR`: only for durable mounted storage; prefer object storage for Cloud Run

Never use demo credentials in production. Create the initial manager account through a controlled provisioning process, set a unique password, and verify staff roles before opening the system.

## Operational release checklist

- [ ] Run `npm ci`, `npm run lint`, and `npm test` in CI.
- [ ] Verify the production build and startup using production-like environment variables.
- [ ] Verify MongoDB transaction/replica-set requirements for any transaction-based features.
- [ ] Configure persistent object storage for uploaded images.
- [ ] Schedule encrypted database backups and perform a restore drill.
- [ ] Configure uptime, error-rate, database and resource alerts.
- [ ] Verify HTTPS, CORS, cookie security, rate limits and Socket.IO reconnect behaviour.
- [ ] Create a unique deployment and database for each business.
- [ ] Rotate secrets and revoke default/demo accounts before go-live.
- [ ] Test end-of-day payment reconciliation and inventory counts with real staff workflows.

## Current limitations

The application still requires a production deployment configuration, durable object-storage adapter, distributed rate-limit store for multi-instance deployments, and end-to-end operational verification. Cash/card/MoMo entries currently represent staff-recorded payments; they are not provider-confirmed mobile-money transactions. Do not describe MoMo as automatically verified until a payment-provider integration and webhook verification are implemented.
