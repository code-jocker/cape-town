import 'dotenv/config';

function int(v, d) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
}

function readCloudinaryCredentials() {
  const raw = process.env.CLOUDINARY_URL;
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'cloudinary:' || !parsed.hostname || !parsed.username || !parsed.password) throw new Error();
      return {
        cloudName: parsed.hostname,
        apiKey: decodeURIComponent(parsed.username),
        apiSecret: decodeURIComponent(parsed.password)
      };
    } catch {
      throw new Error('CLOUDINARY_URL must use cloudinary://API_KEY:API_SECRET@CLOUD_NAME');
    }
  }
  return {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: process.env.CLOUDINARY_API_KEY || '',
    apiSecret: process.env.CLOUDINARY_API_SECRET || ''
  };
}

const env = process.env.NODE_ENV || 'development';
const cloudinaryCredentials = readCloudinaryCredentials();
const frontendUrl = (process.env.FRONTEND_URL || (env === 'production' ? 'https://digital-menu-scan.web.app' : (process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`))).replace(/\\/+$/, '');
const corsOrigin = [...new Set([
  ...(process.env.CORS_ORIGIN || '*').split(',').map((s) => s.trim()).filter(Boolean),
  frontendUrl,
  'https://digital-menu-scan.web.app',
  'https://digital-menu-scan.firebaseapp.com'
])];

export const config = {
  env,
  isProd: env === 'production',
  port: int(process.env.PORT, 3000),
  baseUrl: process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`,
  frontendUrl,
  tableTokenTtl: process.env.TABLE_TOKEN_TTL || '5y',
  mongoUri: process.env.MONGODB_URI || '',
  jwtSecret: process.env.JWT_SECRET || 'dev-jwt-secret',
  jwtExpires: process.env.JWT_EXPIRES || '7d',
  tableTokenSecret: process.env.TABLE_TOKEN_SECRET || 'dev-table-token-secret',
  corsOrigin,
  uploadDir: process.env.UPLOAD_DIR || 'public/uploads',
  cloudinary: { ...cloudinaryCredentials, isConfigured: Boolean(cloudinaryCredentials.cloudName && cloudinaryCredentials.apiKey && cloudinaryCredentials.apiSecret) },
  rateLimit: {
    windowMin: int(process.env.RATE_LIMIT_WINDOW_MIN, 15),
    max: int(process.env.RATE_LIMIT_MAX, 300),
    loginMax: int(process.env.LOGIN_RATE_MAX, 10),
    orderMax: int(process.env.ORDER_RATE_MAX, 5),
    orderWindowMin: int(process.env.ORDER_RATE_WINDOW_MIN, 10),
    requestMax: int(process.env.REQUEST_RATE_MAX, 3),
    requestWindowMin: int(process.env.REQUEST_RATE_WINDOW_MIN, 5)
  },
  lateOrderMinutes: int(process.env.LATE_ORDER_MINUTES, 20),
  warnOrderMinutes: int(process.env.WARN_ORDER_MINUTES, 10),
  autoCloseSessionHours: int(process.env.AUTO_CLOSE_SESSION_HOURS, 3)
};

if (config.isProd) {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || !process.env.TABLE_TOKEN_SECRET || process.env.TABLE_TOKEN_SECRET.length < 32) {
    throw new Error('Production JWT_SECRET and TABLE_TOKEN_SECRET must each be at least 32 characters');
  }
  if (!/^https:\\/\\//i.test(config.frontendUrl)) throw new Error('A public HTTPS FRONTEND_URL is required in production');
  if (config.corsOrigin.includes('*') || !process.env.CORS_ORIGIN) throw new Error('A comma-separated explicit CORS_ORIGIN allowlist is required in production');
  if (process.env.JWT_SECRET === process.env.TABLE_TOKEN_SECRET) throw new Error('JWT_SECRET and TABLE_TOKEN_SECRET must be different values');
}
