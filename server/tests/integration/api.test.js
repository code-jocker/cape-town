/**
 * Integration test: boots the real Express app against a dedicated local test
 * database, seeds a minimal fixture, and exercises the full public + staff API
 * contract (auth, RBAC, table tokens, menu, ordering, idempotency, status
 * transitions, payment, service requests, reports).
 *
 * NOTE: mongodb-memory-server's binary download is unreliable on some machines,
 * so this targets a real mongod at 127.0.0.1:27017 using a throwaway database
 * that is dropped before and after the run.
 *
 * Env vars MUST be set before the dynamic imports below, because config reads
 * process.env at import time (and dotenv never overrides an already-set var).
 */
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cape-town-k-hotel-test';
process.env.JWT_SECRET = 'test-jwt-secret';
process.env.TABLE_TOKEN_SECRET = 'test-table-token-secret';
// Keep the whole suite far below every rate limit so it never flakes.
process.env.RATE_LIMIT_MAX = '100000';
process.env.LOGIN_RATE_MAX = '100000';
process.env.ORDER_RATE_MAX = '100000';
process.env.REQUEST_RATE_MAX = '100000';

const test = (await import('node:test')).default;
const assert = (await import('node:assert/strict')).default;
const request = (await import('supertest')).default;
const bcrypt = (await import('bcrypt')).default;
const mongoose = (await import('mongoose')).default;

const { connectDB, disconnectDB } = await import('../../config/db.js');
const { createApp } = await import('../../app.js');
const { signTableToken } = await import('../../utils/token.js');
const { User } = await import('../../models/User.js');
const { Table } = await import('../../models/Table.js');
const { Category } = await import('../../models/Category.js');
const { MenuItem } = await import('../../models/MenuItem.js');
const { Settings } = await import('../../models/Settings.js');
const { TableSession } = await import('../../models/TableSession.js');
const { StockMovement } = await import('../../models/StockMovement.js');
const { Ingredient } = await import('../../models/Ingredient.js');
const { IngredientMovement } = await import('../../models/IngredientMovement.js');

let app;
let tokenA; // table 1 QR token
let tokenB; // table 2 QR token
let simpleItem;
let optionItem;
let barItem;
let dessertItem;
const cookies = {}; // role -> "ep_token=..."

async function login(username, password) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  const setCookie = res.headers['set-cookie'] || [];
  const auth = setCookie.find((c) => c.startsWith('ep_token='));
  return { status: res.status, body: res.body, cookie: auth ? auth.split(';')[0] : null };
}

test('integration: API contract end to end', async (t) => {
  t.before(async () => {
    await connectDB();
    await mongoose.connection.dropDatabase();

    await Settings.create({ key: 'main', taxRate: 0, serviceCharge: 0 });

    for (const [username, role, password, name] of [
      ['manager', 'manager', 'Paradize2026', 'Test Manager'],
      ['chef', 'chef', 'Kitchen2026', 'Test Chef'],
      ['waiter', 'waiter', 'Service2026', 'Test Waiter']
    ]) {
      await User.create({ name, username, role, passwordHash: await bcrypt.hash(password, 10) });
    }

    const tableA = await Table.create({ number: 1, label: 'Table 1', capacity: 4, qrToken: 'pending' });
    tableA.qrToken = signTableToken(tableA._id, tableA.tokenVersion);
    await tableA.save();
    tokenA = tableA.qrToken;

    const tableB = await Table.create({ number: 2, label: 'Table 2', capacity: 4, qrToken: 'pending' });
    tableB.qrToken = signTableToken(tableB._id, tableB.tokenVersion);
    await tableB.save();
    tokenB = tableB.qrToken;

    const cat = await Category.create({ name: { en: 'Mains' }, sortOrder: 0, isActive: true });
    simpleItem = await MenuItem.create({
      name: { en: 'Grilled Tilapia' },
      price: 4000,
      category: cat._id,
      station: 'kitchen',
      isAvailable: true,
      trackStock: true,
      stockQty: 5,
      sortOrder: 0
    });
    barItem = await MenuItem.create({
      name: { en: 'Fresh Juice' },
      price: 2500,
      category: cat._id,
      station: 'bar',
      isAvailable: true,
      sortOrder: 2
    });
    dessertItem = await MenuItem.create({
      name: { en: 'Chocolate Cake' },
      price: 3000,
      category: cat._id,
      station: 'dessert',
      isAvailable: true,
      sortOrder: 3
    });
    optionItem = await MenuItem.create({
      name: { en: 'Steak' },
      price: 6000,
      category: cat._id,
      station: 'kitchen',
      isAvailable: true,
      sortOrder: 1,
      options: [
        { name: 'Size', required: true, multiple: false, choices: [{ label: 'Regular', extraPrice: 0 }, { label: 'Large', extraPrice: 1500 }] }
      ]
    });

    app = createApp();

    cookies.manager = (await login('manager', 'Paradize2026')).cookie;
    cookies.chef = (await login('chef', 'Kitchen2026')).cookie;
    cookies.waiter = (await login('waiter', 'Service2026')).cookie;
  });

  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await disconnectDB();
  });

  await t.test('health check reports db connected', async () => {
    const res = await request(app).get('/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.data.db, 'connected');
  });

  await t.test('readiness endpoint reports database and durable image storage separately', async () => {
    const res = await request(app).get('/health/ready');
    const storageReady = res.body.data.checks.durableImageStorage === 'configured';
    assert.equal(res.status, storageReady ? 200 : 503);
    assert.equal(res.body.ok, storageReady);
    assert.equal(res.body.data.checks.database, 'connected');
    assert.ok(['configured', 'missing'].includes(res.body.data.checks.durableImageStorage));
    assert.equal(res.headers['cache-control'], 'no-store');
  });

  await t.test('staff logins accept usernames and email addresses; bad password is 401', async () => {
    assert.ok(cookies.manager && cookies.chef && cookies.waiter, 'all three roles logged in');
    await User.updateOne({ username: 'manager' }, { $set: { email: 'manager@test.local' } });
    const byEmail = await login(' MANAGER@TEST.LOCAL ', 'Paradize2026');
    assert.equal(byEmail.status, 200, 'email lookup is case-insensitive and trims whitespace');
    const bad = await request(app).post('/api/auth/login').send({ username: 'manager', password: 'nope' });
    assert.equal(bad.status, 401);
  });

  await t.test('GET /api/auth/me returns the caller identity', async () => {
    const res = await request(app).get('/api/auth/me').set('Cookie', cookies.chef);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.role, 'chef');
  });

  await t.test('manager inventory supports suppliers, purchase receiving, wastage and stocktake', async () => {
    const denied = await request(app).get('/api/inventory/ingredients').set('Cookie', cookies.chef);
    assert.equal(denied.status, 403);
    const created = await request(app).post('/api/inventory/ingredients').set('Cookie', cookies.manager)
      .send({ name: 'Test cooking oil', unit: 'l', currentStock: 2, reorderLevel: 1, averageUnitCost: 1000 });
    assert.equal(created.status, 201);
    const ingredient = created.body.data;
    const supplier = await request(app).post('/api/inventory/suppliers').set('Cookie', cookies.manager)
      .send({ name: 'Test supplier', phone: '+250700000000' });
    assert.equal(supplier.status, 201);
    const inactiveSupplier = await request(app).post('/api/inventory/suppliers').set('Cookie', cookies.manager)
      .send({ name: 'Inactive supplier', isActive: false });
    assert.equal(inactiveSupplier.status, 201);
    const inactivePurchase = await request(app).post('/api/inventory/purchases').set('Cookie', cookies.manager)
      .send({ supplier: inactiveSupplier.body.data._id, lines: [{ ingredient: ingredient._id, quantity: 1, unitCost: 1000 }] });
    assert.equal(inactivePurchase.status, 409, 'inactive suppliers cannot receive new purchase orders');
    const duplicateLines = await request(app).post('/api/inventory/purchases').set('Cookie', cookies.manager)
      .send({ supplier: supplier.body.data._id, lines: [
        { ingredient: ingredient._id, quantity: 1, unitCost: 1000 },
        { ingredient: ingredient._id, quantity: 2, unitCost: 1200 }
      ] });
    assert.equal(duplicateLines.status, 422, 'duplicate ingredient lines must be rejected by request validation');
    const po = await request(app).post('/api/inventory/purchases').set('Cookie', cookies.manager)
      .send({ supplier: supplier.body.data._id, lines: [{ ingredient: ingredient._id, quantity: 3, unitCost: 1200 }] });
    assert.equal(po.status, 201);
    const received = await request(app).post('/api/inventory/purchases/' + po.body.data._id + '/receive')
      .set('Cookie', cookies.manager).send({ idempotencyKey: 'receipt-test-key-0001', lines: [{ ingredient: ingredient._id, quantity: 3 }] });
    assert.equal(received.status, 200);
    assert.equal(received.body.data.status, 'received');
    const duplicateReceipt = await request(app).post('/api/inventory/purchases/' + po.body.data._id + '/receive').set('Cookie', cookies.manager).send({ idempotencyKey: 'receipt-test-key-0001', lines: [{ ingredient: ingredient._id, quantity: 3 }] });
    assert.equal(duplicateReceipt.status, 409);
    const adjusted = await request(app).post('/api/inventory/ingredients/' + ingredient._id + '/wastage')
      .set('Cookie', cookies.manager).send({ quantity: 1, reason: 'Damaged container' });
    assert.equal(adjusted.status, 200);
    assert.equal(adjusted.body.data.currentStock, 4);
    const stocktake = await request(app).post('/api/inventory/stocktake').set('Cookie', cookies.manager)
      .send({ reason: 'Weekly count', entries: [{ ingredient: ingredient._id, counted: 3.5 }] });
    assert.equal(stocktake.status, 200);
    assert.equal(stocktake.body.data[0].after, 3.5);
    const movements = await request(app).get('/api/inventory/movements?ingredient=' + ingredient._id).set('Cookie', cookies.manager);
    assert.equal(movements.status, 200);
    assert.ok(movements.body.data.length >= 4);
  });

  await t.test('logout expires the staff authentication cookie', async () => {
    const res = await request(app).post('/api/auth/logout').set('Cookie', cookies.manager);
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    const expired = (res.headers['set-cookie'] || []).find((value) => value.startsWith('ep_token='));
    assert.ok(expired, 'logout must send an expired ep_token cookie');
    assert.match(expired, /Max-Age=0/i);
    assert.match(expired, /Path=\//i);
    // Logout now revokes the server token too; obtain a fresh session for later tests.
    const relogin = await login('manager', 'Paradize2026');
    assert.equal(relogin.status, 200);
    cookies.manager = relogin.cookie;
  });

  await t.test('tables are manager-only (RBAC)', async () => {
    const asManager = await request(app).get('/api/tables').set('Cookie', cookies.manager);
    assert.equal(asManager.status, 200);
    assert.equal(asManager.body.data.length, 2);

    const asChef = await request(app).get('/api/tables').set('Cookie', cookies.chef);
    assert.equal(asChef.status, 403);

    const anon = await request(app).get('/api/tables');
    assert.equal(anon.status, 401);
  });

  await t.test('public table token resolves a session; bad token is 401', async () => {
    const ok = await request(app).get(`/api/public/table/${tokenA}`);
    assert.equal(ok.status, 200);
    assert.ok(ok.body.data.sessionId, 'session issued');

    const bad = await request(app).get('/api/public/table/not-a-real-token');
    assert.equal(bad.status, 401);
  });

  await t.test('public menu lists available items', async () => {
    const res = await request(app).get('/api/public/menu').query({ t: tokenA, lang: 'en' });
    assert.equal(res.status, 200);
    const names = res.body.data.items.map((i) => i.name.en);
    assert.ok(names.includes('Grilled Tilapia'));
    assert.ok(names.includes('Steak'));
    // Internal stock counters must never leak to the public menu.
    assert.equal(res.body.data.items[0].stockQty, undefined);
  });

  let orderId;
  let sessionIdA;

  await t.test('place an order, then idempotency returns the same order', async () => {
    sessionIdA = (await request(app).get(`/api/public/table/${tokenA}`)).body.data.sessionId;
    const key = `itest-${Date.now()}`;
    const body = { items: [{ menuItemId: String(simpleItem._id), quantity: 2 }], idempotencyKey: key };

    const first = await request(app).post('/api/public/orders').set('x-table-token', tokenA).send(body);
    assert.equal(first.status, 201);
    assert.match(first.body.data.order.orderNumber, /^EP-\d{4}$/);
    assert.equal(first.body.data.order.total, 8000); // 4000 * 2, no tax/service
    assert.equal(first.body.data.duplicate, false);
    orderId = first.body.data.order.id;

    const dup = await request(app).post('/api/public/orders').set('x-table-token', tokenA).send(body);
    assert.equal(dup.status, 200);
    assert.equal(dup.body.data.duplicate, true);
    assert.equal(dup.body.data.order.id, orderId);
  });

  await t.test('only managers can set kitchen order priority', async () => {
    const forbidden = await request(app).patch('/api/orders/' + orderId + '/priority')
      .set('Cookie', cookies.chef).send({ priority: 'urgent' });
    assert.equal(forbidden.status, 403);
    const updated = await request(app).patch('/api/orders/' + orderId + '/priority')
      .set('Cookie', cookies.manager).send({ priority: 'vip' });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.priority, 'vip');
  });

  await t.test('kitchen stations complete items independently before order is ready', async () => {
    const created = await request(app)
      .post('/api/public/orders')
      .set('x-table-token', tokenB)
      .send({
        items: [
          { menuItemId: String(barItem._id), quantity: 1 },
          { menuItemId: String(dessertItem._id), quantity: 1 }
        ],
        idempotencyKey: 'itest-station-' + Date.now()
      });
    assert.equal(created.status, 201);
    const id = created.body.data.order.id;
    const patch = (status) => request(app).patch('/api/orders/' + id + '/status')
      .set('Cookie', cookies.chef).send({ status });
    assert.equal((await patch('accepted')).status, 200);
    assert.equal((await patch('preparing')).status, 200);
    assert.equal((await patch('ready')).status, 409, 'whole order cannot be marked ready while station items are pending');

    const itemPatch = (index, status) => request(app)
      .patch('/api/orders/' + id + '/items/' + index + '/preparation')
      .set('Cookie', cookies.chef).send({ status });

    assert.equal((await itemPatch(0, 'preparing')).status, 200);
    const firstReady = await itemPatch(0, 'ready');
    assert.equal(firstReady.status, 200);
    assert.equal(firstReady.body.data.status, 'preparing', 'one station finishing must not complete the full order');

    assert.equal((await itemPatch(1, 'preparing')).status, 200);
    const allReady = await itemPatch(1, 'ready');
    assert.equal(allReady.status, 200);
    assert.equal(allReady.body.data.status, 'ready', 'order becomes ready after every station item is ready');
  });

  await t.test('restocking and cancellation never override a manual menu pause', async () => {
    const pausedItem = await MenuItem.create({
      name: { en: 'Manual pause test item' }, price: 1000,
      category: simpleItem.category, station: 'kitchen', isAvailable: true,
      trackStock: true, stockQty: 2
    });
    const created = await request(app).post('/api/public/orders').set('x-table-token', tokenB)
      .send({ items: [{ menuItemId: String(pausedItem._id), quantity: 1 }], idempotencyKey: `itest-pause-${Date.now()}` });
    assert.equal(created.status, 201);
    const id = created.body.data.order.id;
    const accepted = await request(app).patch(`/api/orders/${id}/status`)
      .set('Cookie', cookies.chef).send({ status: 'accepted' });
    assert.equal(accepted.status, 200);

    const paused = await request(app).patch(`/api/menu/items/${pausedItem._id}/availability`)
      .set('Cookie', cookies.manager).send({ isAvailable: false });
    assert.equal(paused.status, 200);
    assert.equal(paused.body.data.isPaused, true);
    assert.equal(paused.body.data.isAvailable, false);

    const cancelled = await request(app).post(`/api/orders/${id}/cancel`)
      .set('Cookie', cookies.manager).send({ reason: 'Test cancellation' });
    assert.equal(cancelled.status, 200);
    const afterRestore = await (await import('../../models/MenuItem.js')).MenuItem.findById(pausedItem._id).lean();
    assert.equal(afterRestore.isAvailable, false, 'restored stock must not clear a manual pause');
    assert.equal(afterRestore.isPaused, true);

    const resumed = await request(app).patch(`/api/menu/items/${pausedItem._id}/availability`)
      .set('Cookie', cookies.manager).send({ isAvailable: true });
    assert.equal(resumed.status, 200);
    assert.equal(resumed.body.data.isPaused, false);
    assert.equal(resumed.body.data.isAvailable, true);

    // Keep this isolated fixture from changing stock-movement totals in later tests.
    await StockMovement.deleteMany({ menuItem: pausedItem._id });
    await MenuItem.deleteOne({ _id: pausedItem._id });
  });

  await t.test('order missing a required option is rejected', async () => {
    const res = await request(app)
      .post('/api/public/orders')
      .set('x-table-token', tokenA)
      .send({ items: [{ menuItemId: String(optionItem._id), quantity: 1 }], idempotencyKey: `itest-opt-${Date.now()}` });
    assert.ok(res.status >= 400 && res.status < 500, `expected 4xx, got ${res.status}`);
  });

  await t.test('order with an unknown item id is rejected', async () => {
    const res = await request(app)
      .post('/api/public/orders')
      .set('x-table-token', tokenA)
      .send({ items: [{ menuItemId: '507f1f77bcf86cd799439011', quantity: 1 }], idempotencyKey: `itest-bogus-${Date.now()}` });
    assert.ok(res.status >= 400 && res.status < 500, `expected 4xx, got ${res.status}`);
  });

  await t.test('customer sees their own session order', async () => {
    const res = await request(app).get('/api/public/session/orders').query({ sid: sessionIdA }).set('x-table-token', tokenA);
    assert.equal(res.status, 200);
    assert.ok(res.body.data.orders.some((o) => o.id === orderId));
  });

  await t.test('chef walks the order to ready; illegal transitions blocked; waiter serves', async () => {
    const patch = (status, cookie) =>
      request(app).patch(`/api/orders/${orderId}/status`).set('Cookie', cookie).send({ status });

    assert.equal((await patch('accepted', cookies.chef)).status, 200);
    assert.equal((await patch('preparing', cookies.chef)).status, 200);
    const itemPatch = (status) => request(app).patch(`/api/orders/${orderId}/items/0/preparation`).set('Cookie', cookies.chef).send({ status });
    assert.equal((await itemPatch('preparing')).status, 200);
    assert.equal((await itemPatch('ready')).status, 200);

    // ready -> accepted is not a legal transition.
    const illegal = await patch('accepted', cookies.chef);
    assert.ok(illegal.status >= 400, `expected 4xx, got ${illegal.status}`);

    assert.equal((await patch('served', cookies.waiter)).status, 200);

    // A generic status update must never bypass the payment ledger.
    assert.equal((await patch('paid', cookies.waiter)).status, 409);

    const cust = await request(app).get(`/api/public/orders/${orderId}`).query({ sid: sessionIdA }).set('x-table-token', tokenA);
    assert.equal(cust.body.data.status, 'served');
    const unpaidSales = await request(app).get('/api/reports/sales').set('Cookie', cookies.manager);
    assert.equal(unpaidSales.body.data.length, 0, 'unpaid orders must not be reported as revenue');
  });

  await t.test('customer feedback is accepted only once under concurrent submissions', async () => {
    const submit = (rating, comment) => request(app)
      .post(`/api/public/orders/${orderId}/feedback`)
      .set('x-table-token', tokenA)
      .send({ sid: sessionIdA, rating, comment });
    const results = await Promise.all([
      submit(5, 'Excellent service'),
      submit(4, 'Very good')
    ]);
    assert.equal(results.filter((result) => result.status === 200).length, 1);
    assert.equal(results.filter((result) => result.status === 409).length, 1);
    const order = await (await import('../../models/Order.js')).Order.findById(orderId).lean();
    assert.ok([4, 5].includes(order.feedback.rating));
  });

  await t.test('waiter records one payment; duplicate payment is rejected', async () => {
    const res = await request(app).post(`/api/orders/${orderId}/pay`).set('Cookie', cookies.waiter).send({ method: 'cash' });
    assert.equal(res.status, 200);
    const duplicate = await request(app).post(`/api/orders/${orderId}/pay`).set('Cookie', cookies.waiter).send({ method: 'cash' });
    assert.equal(duplicate.status, 409);
  });

  await t.test('whole-session payment is atomic and stock movements are audited', async () => {
    const created = await request(app)
      .post('/api/public/orders')
      .set('x-table-token', tokenA)
      .send({ items: [{ menuItemId: String(simpleItem._id), quantity: 1 }], idempotencyKey: `itest-session-pay-${Date.now()}` });
    assert.equal(created.status, 201);
    const secondOrderId = created.body.data.order.id;
    const tableSession = await TableSession.findOne({ sessionId: sessionIdA }).lean();
    assert.equal(tableSession.paymentStatus, 'partial');
    assert.equal(tableSession.totalAmount, 12000);

    const patch = (status) => request(app)
      .patch(`/api/orders/${secondOrderId}/status`)
      .set('Cookie', cookies.chef)
      .send({ status });
    assert.equal((await patch('accepted')).status, 200);
    assert.equal((await patch('preparing')).status, 200);
    const itemPatch = (status) => request(app).patch(`/api/orders/${secondOrderId}/items/0/preparation`).set('Cookie', cookies.chef).send({ status });
    assert.equal((await itemPatch('preparing')).status, 200);
    assert.equal((await itemPatch('ready')).status, 200);

    const paid = await request(app)
      .post(`/api/sessions/${tableSession._id}/pay`)
      .set('Cookie', cookies.waiter)
      .send({ method: 'cash' });
    assert.equal(paid.status, 200);
    assert.equal(paid.body.data.paymentStatus, 'paid');
    assert.equal(paid.body.data.amount, 4000);

    const customerView = await request(app)
      .get('/api/public/session/orders')
      .query({ sid: sessionIdA })
      .set('x-table-token', tokenA);
    assert.ok(customerView.body.data.orders.every((order) => order.status === 'paid'));

    const movements = await StockMovement.find({ menuItem: simpleItem._id }).lean();
    assert.equal(movements.length, 2);
    assert.ok(movements.every((movement) => movement.type === 'order_decrement'));

    const menuItem = await MenuItem.findById(simpleItem._id).lean();
    const adjusted = await request(app)
      .patch(`/api/menu/items/${simpleItem._id}`)
      .set('Cookie', cookies.manager)
      .send({ stockQty: menuItem.stockQty + 3 });
    assert.equal(adjusted.status, 200);
    const history = await request(app)
      .get('/api/menu/stock-movements')
      .set('Cookie', cookies.manager);
    assert.equal(history.status, 200);
    assert.equal(history.body.data.total, 3);
    assert.equal(history.body.data.rows[0].type, 'manual_adjustment');

    const recipeIngredient = await Ingredient.create({ name: 'Recipe test salt', unit: 'g', currentStock: 10, reorderLevel: 1 });
    await MenuItem.updateOne({ _id: simpleItem._id }, { $set: { recipeIngredients: [{ ingredient: recipeIngredient._id, quantity: 2 }] } });
    const cancelOrder = await request(app)
      .post('/api/public/orders')
      .set('x-table-token', tokenA)
      .send({ items: [{ menuItemId: String(simpleItem._id), quantity: 1 }], idempotencyKey: `itest-stock-restore-${Date.now()}` });
    assert.equal(cancelOrder.status, 201);
    const cancelId = cancelOrder.body.data.order.id;
    const accept = await request(app).patch(`/api/orders/${cancelId}/status`).set('Cookie', cookies.chef).send({ status: 'accepted' });
    assert.equal(accept.status, 200);
    assert.equal((await Ingredient.findById(recipeIngredient._id).lean()).currentStock, 8);
    const preparing = await request(app).patch(`/api/orders/${cancelId}/status`).set('Cookie', cookies.chef).send({ status: 'preparing' });
    assert.equal(preparing.status, 200);
    const cancelled = await request(app).post(`/api/orders/${cancelId}/cancel`).set('Cookie', cookies.manager).send({ reason: 'Customer changed their mind' });
    assert.equal(cancelled.status, 200);
    const restored = await MenuItem.findById(simpleItem._id).lean();
    assert.equal(restored.stockQty, 5);
    assert.equal((await Ingredient.findById(recipeIngredient._id).lean()).currentStock, 10);
    const recipeMovements = await IngredientMovement.find({ ingredient: recipeIngredient._id }).lean();
    assert.ok(recipeMovements.some((movement) => movement.type === 'recipe_consumption'));
    assert.ok(recipeMovements.some((movement) => movement.type === 'recipe_restore'));
    const finalMovements = await StockMovement.find({ menuItem: simpleItem._id }).lean();
    assert.ok(finalMovements.some((movement) => movement.type === 'order_restore'));
    assert.equal(finalMovements.length, 5);
  });

  await t.test('manager can record an idempotent full refund', async () => {
    const key = `itest-refund-${Date.now()}`;
    const refund = await request(app).post(`/api/orders/${orderId}/refund`)
      .set('Cookie', cookies.manager)
      .send({ reason: 'Customer dispute resolved', idempotencyKey: key });
    assert.equal(refund.status, 200);
    assert.equal(refund.body.data.refunded, true);
    assert.equal(refund.body.data.amount, 8000);

    const duplicate = await request(app).post(`/api/orders/${orderId}/refund`)
      .set('Cookie', cookies.manager)
      .send({ reason: 'Customer dispute resolved', idempotencyKey: key });
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.body.data.duplicate, true);

    const secondRefund = await request(app).post(`/api/orders/${orderId}/refund`)
      .set('Cookie', cookies.manager)
      .send({ reason: 'Duplicate attempt', idempotencyKey: `${key}-second` });
    assert.equal(secondRefund.status, 409);
  });

  await t.test('kitchen marks a station ready atomically and retries safely', async () => {
    const created = await request(app).post('/api/public/orders').set('x-table-token', tokenB)
      .send({ items: [{ menuItemId: String(simpleItem._id), quantity: 1 }], idempotencyKey: `itest-station-ready-${Date.now()}` });
    assert.equal(created.status, 201);
    const id = created.body.data.order.id;
    const patch = (status) => request(app).patch(`/api/orders/${id}/status`)
      .set('Cookie', cookies.chef).send({ status });
    assert.equal((await patch('accepted')).status, 200);
    assert.equal((await patch('preparing')).status, 200);

    const ready = await request(app).post(`/api/orders/${id}/mark-ready`)
      .set('Cookie', cookies.chef).send({ station: 'kitchen' });
    assert.equal(ready.status, 200);
    assert.equal(ready.body.data.changedCount, 1);
    assert.equal(ready.body.data.order.status, 'ready');
    assert.equal(ready.body.data.order.items[0].prepStatus, 'ready');

    const retry = await request(app).post(`/api/orders/${id}/mark-ready`)
      .set('Cookie', cookies.chef).send({ station: 'kitchen' });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.data.changedCount, 0);
  });

  await t.test('another table cannot read this order or bill (session isolation)', async () => {
    const bill = await request(app).get(`/api/public/bill/${sessionIdA}`).set('x-table-token', tokenB);
    assert.equal(bill.status, 404);
    const sidB = (await request(app).get(`/api/public/table/${tokenB}`)).body.data.sessionId;
    const res = await request(app).get(`/api/public/orders/${orderId}`).query({ sid: sidB }).set('x-table-token', tokenB);
    assert.equal(res.status, 403);
  });

  await t.test('service request flow: customer raises, waiter handles', async () => {
    const raised = await request(app).post('/api/public/requests').set('x-table-token', tokenA).send({ type: 'waiter' });
    assert.equal(raised.status, 201);
    const id = raised.body.data.id;

    const handled = await request(app).patch(`/api/requests/${id}/handle`).set('Cookie', cookies.waiter);
    assert.equal(handled.status, 200);
  });

  await t.test('manager live stats and sales report respond', async () => {
    const stats = await request(app).get('/api/orders/stats/live').set('Cookie', cookies.manager);
    assert.equal(stats.status, 200);
    assert.notEqual(stats.body.data.activeOrders, undefined);

    const sales = await request(app).get('/api/reports/sales').query({ group: 'day' }).set('Cookie', cookies.manager);
    assert.equal(sales.status, 200);
    assert.ok(Array.isArray(sales.body.data.rows ?? sales.body.data));
  });

  await t.test('reports are manager-only', async () => {
    const res = await request(app).get('/api/reports/sales').set('Cookie', cookies.chef);
    assert.equal(res.status, 403);
  });

  await t.test('table QR PNG renders for a manager', async () => {
    const tables = await request(app).get('/api/tables').set('Cookie', cookies.manager);
    const id = tables.body.data[0]._id;
    const png = await request(app).get(`/api/tables/${id}/qr.png`).set('Cookie', cookies.manager);
    assert.equal(png.status, 200);
    assert.match(png.headers['content-type'], /image\/png/);
  });


  await t.test('staff role changes revoke existing sessions', async () => {
    const list = await request(app).get('/api/staff').set('Cookie', cookies.manager);
    assert.equal(list.status, 200);
    const waiter = list.body.data.find((user) => user.username === 'waiter');
    assert.ok(waiter);
    const updated = await request(app).patch(`/api/staff/${waiter._id}`)
      .set('Cookie', cookies.manager).send({ role: 'chef' });
    assert.equal(updated.status, 200);
    const stale = await request(app).get('/api/auth/me').set('Cookie', cookies.waiter);
    assert.equal(stale.status, 401);
  });

  await t.test('logout revokes the server-side staff session', async () => {
    const logout = await request(app).post('/api/auth/logout').set('Cookie', cookies.manager);
    assert.equal(logout.status, 200);
    const me = await request(app).get('/api/auth/me').set('Cookie', cookies.manager);
    assert.equal(me.status, 401);
  });
});
