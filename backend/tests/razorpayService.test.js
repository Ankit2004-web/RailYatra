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

test('Razorpay keys ignore wrapping quotes from Render secrets', () => {
    const prevId = process.env.RAZORPAY_KEY_ID;
    const prevSecret = process.env.RAZORPAY_KEY_SECRET;
    process.env.RAZORPAY_KEY_ID = '"rzp_test_quoted"';
    process.env.RAZORPAY_KEY_SECRET = "'secret_quoted'";
    const service = loadService();
    assert.equal(service.isConfigured(), true);
    assert.equal(service.keyId(), 'rzp_test_quoted');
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

test('createOrder uses Razorpay REST when keys are set', async () => {
    const prevId = process.env.RAZORPAY_KEY_ID;
    const prevSecret = process.env.RAZORPAY_KEY_SECRET;
    const prevFetch = global.fetch;
    process.env.RAZORPAY_KEY_ID = 'rzp_test_livekey';
    process.env.RAZORPAY_KEY_SECRET = 'test_secret';
    global.fetch = async (url, options) => {
        assert.match(String(url), /api\.razorpay\.com\/v1\/orders/);
        assert.equal(options.method, 'POST');
        const body = JSON.parse(options.body);
        assert.equal(body.amount, 25000);
        assert.equal(body.currency, 'INR');
        return {
            ok: true,
            status: 200,
            json: async () => ({ id: 'order_test123', amount: 25000, currency: 'INR' })
        };
    };
    const service = loadService();
    const order = await service.createOrder(250, 42);
    assert.equal(order.devMode, false);
    assert.equal(order.id, 'order_test123');
    assert.equal(order.key, 'rzp_test_livekey');
    global.fetch = prevFetch;
    if (prevId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = prevId;
    if (prevSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = prevSecret;
    loadService();
});

test('createOrder explains a Razorpay 401 key mismatch', async () => {
    const prevId = process.env.RAZORPAY_KEY_ID;
    const prevSecret = process.env.RAZORPAY_KEY_SECRET;
    const prevFetch = global.fetch;
    process.env.RAZORPAY_KEY_ID = 'rzp_test_livekey';
    process.env.RAZORPAY_KEY_SECRET = 'wrong_secret';
    global.fetch = async () => ({
        ok: false,
        status: 401,
        json: async () => ({ error: { description: 'Authentication failed' } })
    });
    const service = loadService();
    await assert.rejects(
        () => service.createOrder(250, 42),
        /matching pair|authentication failed|rejected the API keys/i
    );
    global.fetch = prevFetch;
    if (prevId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = prevId;
    if (prevSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = prevSecret;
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
