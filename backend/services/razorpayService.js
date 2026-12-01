const crypto = require('crypto');

let razorpayClient = null;

function envKey(name) {
    let value = String(process.env[name] || '').replace(/^\uFEFF/, '').trim();
    value = value.replace(/[\r\n]+/g, '').trim();
    if (
        (value.startsWith('"') && value.endsWith('"'))
        || (value.startsWith("'") && value.endsWith("'"))
    ) {
        value = value.slice(1, -1).trim();
    }
    if (!value || value === 'undefined' || value === 'null') return '';
    return value;
}

function keyId() {
    return envKey('RAZORPAY_KEY_ID') || envKey('RAZORPAY_KEYID');
}

function keySecret() {
    return envKey('RAZORPAY_KEY_SECRET') || envKey('RAZORPAY_SECRET');
}

const isConfigured = () => Boolean(keyId() && keySecret());

const getClient = () => {
    if (!isConfigured()) return null;
    if (!razorpayClient) {
        try {
            const Razorpay = require('razorpay');
            razorpayClient = new Razorpay({
                key_id: keyId(),
                key_secret: keySecret()
            });
        } catch (error) {
            razorpayClient = null;
            return null;
        }
    }
    return razorpayClient;
};

const toPaise = (amount) => {
    const paise = Math.round(Number(amount) * 100);
    if (!Number.isFinite(paise) || paise < 100) {
        throw new Error('Payable amount must be at least ₹1.00');
    }
    return paise;
};

const createDevOrder = (amountPaise, bookingId) => ({
    devMode: true,
    id: `dev_order_${bookingId}_${Date.now()}`,
    amount: amountPaise,
    currency: 'INR',
    key: 'dev_mode'
});

function razorpayHttpError(status, payload) {
    const description = payload?.error?.description
        || payload?.error?.reason
        || payload?.message
        || `Razorpay request failed (${status})`;
    if (status === 401 || /authentication failed/i.test(description)) {
        const err = new Error(
            'Razorpay rejected the API keys. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET as a matching pair on Render, then redeploy.'
        );
        err.status = 401;
        return err;
    }
    const err = new Error(description);
    err.status = status;
    err.code = payload?.error?.code;
    return err;
}

async function createRazorpayOrder(amountPaise, bookingId) {
    const auth = Buffer.from(`${keyId()}:${keySecret()}`).toString('base64');
    const payloadBody = JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: `bk_${bookingId}_${Date.now()}`.slice(0, 40),
        notes: { bookingId: String(bookingId) }
    });

    let lastError = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
            const response = await fetch('https://api.razorpay.com/v1/orders', {
                method: 'POST',
                headers: {
                    Authorization: `Basic ${auth}`,
                    'Content-Type': 'application/json'
                },
                body: payloadBody,
                signal: AbortSignal.timeout(15000)
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload?.id) {
                throw razorpayHttpError(response.status, payload);
            }
            return payload;
        } catch (err) {
            lastError = err;
            const retryable = err.name === 'TimeoutError' || err.name === 'AbortError'
                || /fetch|network|ECONN|ENOTFOUND|ETIMEDOUT/i.test(err.message || '');
            if (!retryable || attempt === 2) throw err;
        }
    }
    throw lastError;
}

const createOrder = async (amount, bookingId) => {
    const amountPaise = toPaise(amount);

    if (!isConfigured()) {
        return createDevOrder(amountPaise, bookingId);
    }

    const order = await createRazorpayOrder(amountPaise, bookingId);
    return {
        devMode: false,
        id: order.id,
        amount: order.amount,
        currency: order.currency || 'INR',
        key: keyId()
    };
};

const verifyPayment = ({ orderId, paymentId, signature }) => {
    if (String(orderId).startsWith('dev_order_')) {
        return true;
    }

    if (!isConfigured()) return false;
    if (!signature) return false;

    const body = `${orderId}|${paymentId}`;
    const expected = crypto
        .createHmac('sha256', keySecret())
        .update(body)
        .digest('hex');

    try {
        return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(signature)));
    } catch {
        return expected === signature;
    }
};

const isWebhookConfigured = () => Boolean(process.env.RAZORPAY_WEBHOOK_SECRET);

const verifyWebhookSignature = (rawBody, signature) => {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret || !signature) return false;

    const expected = crypto
        .createHmac('sha256', secret)
        .update(rawBody)
        .digest('hex');

    return expected === signature;
};

const processRefund = async ({ paymentId, amount }) => {
    if (!isConfigured() || String(paymentId).startsWith('dev_pay_')) {
        return { devMode: true, id: `dev_refund_${paymentId}_${Date.now()}` };
    }

    const client = getClient();
    if (!client) {
        return { devMode: true, id: `dev_refund_${paymentId}_${Date.now()}` };
    }

    const amountPaise = Math.round(Number(amount) * 100);
    const refund = await client.payments.refund(paymentId, { amount: amountPaise });
    return refund;
};

module.exports = {
    isConfigured,
    isWebhookConfigured,
    createOrder,
    verifyPayment,
    verifyWebhookSignature,
    processRefund,
    keyId
};
