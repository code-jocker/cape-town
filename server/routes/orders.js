import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as orders from '../controllers/orderController.js';

const router = Router();
router.use(requireAuth);

const statusSchema = z.object({ status: z.enum(['accepted', 'preparing', 'ready', 'served', 'paid']), reason: z.string().max(300).optional() });
const itemPreparationSchema = z.object({ status: z.enum(['preparing', 'paused', 'ready']) });
const markReadySchema = z.object({ station: z.enum(['all', 'kitchen', 'bar', 'dessert']) });
const cancelSchema = z.object({ reason: z.string().min(3).max(300) });
const paySchema = z.object({ method: z.enum(['cash', 'card', 'momo']) });
const refundSchema = z.object({ reason: z.string().min(3).max(300), idempotencyKey: z.string().min(12).max(100) });
const prioritySchema = z.object({ priority: z.enum(['normal', 'urgent', 'vip']) });
const editSchema = z.object({ notes: z.string().max(300) });

router.get('/', orders.listOrders);
router.get('/stats/live', orders.liveStats);
router.get('/feedback', requireRole('manager'), orders.listFeedback);
router.get('/:id', orders.getOrder);
router.patch('/:id/status', validate(statusSchema), orders.patchStatus);
router.post('/:id/mark-ready', requireRole('chef', 'manager'), validate(markReadySchema), orders.markReady);
router.patch('/:id/priority', requireRole('manager'), validate(prioritySchema), orders.patchPriority);
router.patch('/:id/items/:itemIndex/preparation', requireRole('chef', 'manager'), validate(itemPreparationSchema), orders.patchItemPreparation);
router.patch('/:id', requireRole('manager'), validate(editSchema), orders.patchOrder);
router.post('/:id/cancel', validate(cancelSchema), orders.cancelOrder);
router.post('/:id/pay', requireRole('waiter', 'manager', 'chef'), validate(paySchema), orders.pay);
router.post('/:id/refund', requireRole('manager'), validate(refundSchema), orders.refund);
export default router;
