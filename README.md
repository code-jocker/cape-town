# Cape Town K Hotel

QR-based restaurant ordering and operations platform for Cape Town K Hotel.

## Architecture

- Frontend: static customer and manager interfaces hosted on Firebase Hosting.
- API: Node.js, Express and Socket.IO hosted on Render.
- Database: MongoDB Atlas.
- Durable menu image storage: Cloudinary (required for production uploads).

## Local development

Requirements: Node.js 20+ and MongoDB.

```bash
npm ci
npm run dev
```

The development server starts the API on port 3000. If `MONGODB_URI` is not set outside production, the server uses an in-memory MongoDB instance; that data is lost when the process stops.

## Checks

```bash
npm run lint
npm test
```

Integration tests require a MongoDB replica set. The GitHub Actions workflow provisions a disposable replica set for CI.

## Production deployment

See [Deployment guide](docs/DEPLOYMENT.md) and the [Production readiness checklist](docs/PRODUCTION_READINESS.md).

Production is not considered launch-ready until the P0 gates are verified, including durable image storage, encrypted backups and a successful restore drill, payment reconciliation, and operational smoke tests.

## Important payment note

Cash/card/MoMo entries made by staff are operational records. They are not provider-confirmed settlement. A live MoMo integration requires provider credentials, signed webhook verification, replay protection, reconciliation and refund handling.
