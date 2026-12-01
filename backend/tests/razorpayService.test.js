const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

function loadService() {
    delete require.cache[require.resolve('../services/razorpayService')];
    return require('../services/razorpayService');
}

test('Razorpay is unconfigured when keys are blank', () => {
    const prevId = process.env.RAZORPAY_KEY_ID;
    const prevSecret = process.env.RAZORPAY_KEY_SECRET;
    process.env.RAZORPAY_KEY_ID = '  ';
    process.env.RAZORPAY_KEY_SECRET = '';
    const service = loadService();
    assert.equal(service.isConfigured(), false);
    if (prevId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = prevId;
    if (prevSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = prevSecret;
    loadService();
});

test('createOrder falls back to demo mode without keys', async () => {
    const prevId = process.env.RAZORPAY_KEY_ID;
    const prevSecret = process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    const service = loadService();
    const order = await service.createOrder(250, 99);
    assert.equal(order.devMode, true);
    assert.equal(order.amount, 25000);
    assert.match(order.id, /^dev_order_99_/);
    if (prevId !== undefined) process.env.RAZORPAY_KEY_ID = prevId;
    if (prevSecret !== undefined) process.env.RAZORPAY_KEY_SECRET = prevSecret;
    loadService();
});

test('verifyPayment accepts a matching HMAC signature', () => {
    const prevId = process.env.RAZORPAY_KEY_ID;
    const prevSecret = process.env.RAZORPAY_KEY_SECRET;
    process.env.RAZORPAY_KEY_ID = 'rzp_test_key';
    process.env.RAZORPAY_KEY_SECRET = 'test_secret';
    const service = loadService();
    const orderId = 'order_abc';
    const paymentId = 'pay_xyz';
    const signature = crypto.createHmac('sha256', 'test_secret').update(`${orderId}|${paymentId}`).digest('hex');
    assert.equal(service.verifyPayment({ orderId, paymentId, signature }), true);
    assert.equal(service.verifyPayment({ orderId, paymentId, signature: 'nope' }), false);
    if (prevId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = prevId;
    if (prevSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = prevSecret;
    loadService();
});
