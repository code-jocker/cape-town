import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import mongoose from 'mongoose';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import mongoSanitize from 'express-mongo-sanitize';
import { config } from './config/env.js';
import apiRoutes from './routes/index.js';
import { requestId } from './middleware/requestId.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { logger } from './utils/logger.js';
import { enforceTrustedOrigin } from './middleware/trustedOrigin.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(requestId);
  app.use(helmet({
    contentSecurityPolicy: { directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'https://digital-menu-scan.web.app', 'https://digital-menu-scan.firebaseapp.com', 'https://res.cloudinary.com', 'https://upload.wikimedia.org', 'data:', 'blob:'],
      connectSrc: ["'self'", 'https://digital-menu-scan.web.app', 'https://digital-menu-scan.firebaseapp.com', 'wss://cape-town-backend.onrender.com', 'https://cape-town-backend.onrender.com'],
      fontSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'self'"],
      upgradeInsecureRequests: config.isProd ? [] : null
    } }, crossOriginResourcePolicy: { policy: 'cross-origin' }
  }));
  app.use(cors({ origin: config.isProd ? config.corsOrigin : (config.corsOrigin.includes('*') ? true : config.corsOrigin), credentials: true }));
  app.use('/api', enforceTrustedOrigin);
  app.use(compression());
  app.use(express.json({ limit: '256kb' }));
  app.use(mongoSanitize());
  const pubDir = path.resolve(process.cwd(), 'public');
  app.use(express.static(pubDir, { etag: true, setHeaders(res, filePath) {
    if (filePath.endsWith('.html') || filePath.endsWith('.pdf')) res.setHeader('Cache-Control', 'no-cache');
    else if (/\.(css|js|svg|png|webp|woff2|json|ico)$/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=3600');
  } }));
  app.use('/uploads', express.static(path.resolve(process.cwd(), config.uploadDir), { maxAge: '7d', immutable: true }));
  app.get('/menu', (req, res) => res.sendFile(path.join(pubDir, 'customer', 'index.html')));
  app.get('/sw.js', (req, res) => { res.set('Service-Worker-Allowed', '/'); res.sendFile(path.join(pubDir, 'sw.js')); });
  app.get('/health', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, data: { status: 'up', env: config.env, db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected', time: new Date().toISOString() } });
  });
  app.get('/health/ready', (_req, res) => {
    const databaseReady = mongoose.connection.readyState === 1;
    const imageStorageReady = config.cloudinary.isConfigured;
    const ready = databaseReady && imageStorageReady;
    res.set('Cache-Control', 'no-store');
    res.status(ready ? 200 : 503).json({
      ok: ready,
      data: {
        status: ready ? 'ready' : 'not_ready',
        checks: {
          database: databaseReady ? 'connected' : 'disconnected',
          durableImageStorage: imageStorageReady ? 'configured' : 'missing'
        },
        time: new Date().toISOString()
      }
    });
  });
  app.use('/api', apiLimiter, apiRoutes);
  app.use('/api', notFound);
  app.use(errorHandler);
  fs.mkdirSync(path.resolve(process.cwd(), config.uploadDir), { recursive: true });
  logger.debug('Express app configured');
  return app;
}
