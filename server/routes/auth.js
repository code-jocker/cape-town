import { Router } from 'express';
import { z } from 'zod';
import { loginLimiter } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';
import * as auth from '../controllers/authController.js';

const router = Router();

// Accept both current clients (username) and older deployed clients (email).
// Normalize the legacy field before validation so stale Firebase assets do not
// fail with "username: Required" while the frontend cache is being refreshed.
const loginSchema = z.preprocess((value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  if (typeof value.username === 'string' && value.username.trim()) return value;
  if (typeof value.email === 'string' && value.email.trim()) {
    return { ...value, username: value.email };
  }
  return value;
}, z.object({
  username: z.string().trim().min(2).max(80),
  password: z.string().min(4).max(200)
}));

router.post('/login', loginLimiter, validate(loginSchema), auth.login);
router.post('/logout', auth.logout);
router.get('/me', requireAuth, auth.me);

export default router;
