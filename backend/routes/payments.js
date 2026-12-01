const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const { body } = require('express-validator');
const bookingRepository = require('../repositories/bookingRepository');
const paymentRepository = require('../repositories/paymentRepository');
const razorpayService = require('../services/razorpayService');
const { isAwaitingPayment } = require('../utils/bookingStatus');
const idempotencyMiddleware = require('../middleware/idempotency');
const auditLogger = require('../middleware/auditLogger');

const paymentRules = [
    body('bookingId').isInt({ min: 1 }).withMessage('Valid booking ID is required')
];

const verifyRules = [
    body('bookingId').isInt({ min: 1 }).withMessage('Valid booking ID is required'),
    body('razorpay_order_id').notEmpty().withMessage('Order ID is required'),
    body('razorpay_payment_id').notEmpty().withMessage('Payment ID is required'),
    body('razorpay_signature').if(() => razorpayService.isConfigured()).notEmpty().withMessage('Payment signature is required')
];

const allowDevPayment = () => !razorpayService.isConfigured();

router.get('/config', (req, res) => {
    const configured = razorpayService.isConfigured();
    res.json({
        devMode: !configured,
        provider: configured ? 'razorpay' : 'dev',
        keyId: configured ? razorpayService.keyId() : null
    });
});

const bookingOwnerId = (booking) => Number(booking?.user?.id ?? booking?.userId ?? booking?.user);

router.post('/create-order', auth, idempotencyMiddleware('/api/payments/create-order'), paymentRules, validate, async (req, res) => {
    try {
        const booking = await bookingRepository.findById(req.body.bookingId);

        if (!booking) {
            return res.status(404).json({ msg: 'Booking not found' });
        }

        if (bookingOwnerId(booking) !== Number(req.user.id)) {
            return res.status(403).json({ msg: 'Not authorized' });
        }

        if (!isAwaitingPayment(booking)) {
            return res.status(400).json({ msg: 'Booking is not awaiting payment' });
        }

        const payableAmount = booking.grandTotal || booking.paymentBreakdown?.totalFare || booking.totalPrice;
        const order = await razorpayService.createOrder(payableAmount, booking.id);
        try {
            await paymentRepository.ensurePending({
                bookingId: booking.id,
                razorpayOrderId: order.id,
                amount: payableAmount
            });
        } catch (payRowErr) {
            console.warn('Payment row save skipped:', payRowErr.message);
        }

        res.json({
            orderId: order.id,
            amount: order.amount,
            currency: order.currency,
            key: order.key || razorpayService.keyId(),
            devMode: Boolean(order.devMode),
            bookingId: booking.id
        });
    } catch (err) {
        console.error('Create order error:', err.message);
        const canFallback = allowDevPayment() || String(process.env.ALLOW_DEV_PAYMENT) === '1';
        if (canFallback) {
            try {
                const booking = await bookingRepository.findById(req.body.bookingId);
                const payableAmount = booking.grandTotal || booking.paymentBreakdown?.totalFare || booking.totalPrice;
                const order = await razorpayService.createOrder(payableAmount, booking.id);
                const fallback = order.devMode
                    ? order
                    : {
                        id: `dev_order_${booking.id}_${Date.now()}`,
                        amount: Math.round(Number(payableAmount) * 100),
                        currency: 'INR',
                        key: 'dev_mode',
                        devMode: true
                    };
                await paymentRepository.ensurePending({
                    bookingId: booking.id,
                    razorpayOrderId: fallback.id,
                    amount: payableAmount
                });
                return res.json({
                    orderId: fallback.id,
                    amount: fallback.amount,
                    currency: fallback.currency,
                    key: fallback.key,
                    devMode: true,
                    bookingId: booking.id
                });
            } catch (fallbackErr) {
                console.error('Dev payment fallback failed:', fallbackErr.message);
            }
        }
        const detail = err.message || 'Unknown payment error';
        let msg = 'Failed to create payment order. Check Razorpay keys or try again.';
        if (/amount must be at least/i.test(detail)) {
            msg = detail;
        } else if (err.status === 401 || /authentication failed|rejected the API keys|key_id|key_secret/i.test(detail)) {
            msg = 'Razorpay rejected the API keys. On Render → Environment, set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET from the same Test Mode pair, then redeploy.';
        } else if (/razorpay|auth|key|forbidden|bad request/i.test(detail)) {
            msg = detail;
        }
        res.status(502).json({
            msg,
            detail: process.env.NODE_ENV === 'production' ? undefined : detail
        });
    }
});

router.post('/verify', auth, idempotencyMiddleware('/api/payments/verify'), verifyRules, validate, auditLogger('payment.verify', 'payment'), async (req, res) => {
    const { bookingId, razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

    try {
        const booking = await bookingRepository.findById(bookingId);

        if (!booking) {
            return res.status(404).json({ msg: 'Booking not found' });
        }

        if (bookingOwnerId(booking) !== Number(req.user.id)) {
            return res.status(403).json({ msg: 'Not authorized' });
        }

        if (!isAwaitingPayment(booking)) {
            return res.status(400).json({ msg: 'Booking is not awaiting payment' });
        }

        const isValid = razorpayService.verifyPayment({
            orderId: razorpay_order_id,
            paymentId: razorpay_payment_id,
            signature: razorpay_signature || ''
        });

        if (!isValid) {
            await paymentRepository.markFailed(bookingId);
            return res.status(400).json({ msg: 'Payment verification failed. You can retry from My Bookings.' });
        }

        await paymentRepository.markPaid(bookingId, razorpay_payment_id);
        const confirmed = await bookingRepository.confirmBooking(bookingId);

        res.json({ msg: 'Payment successful', booking: confirmed });
    } catch (err) {
        console.error('Verify payment error:', err.message);
        res.status(500).json({ msg: 'Payment verification failed' });
    }
});

router.post('/dev-confirm', auth, paymentRules, validate, async (req, res) => {
    if (razorpayService.isConfigured()) {
        return res.status(400).json({ msg: 'Dev confirm is only available without Razorpay keys' });
    }

    try {
        const booking = await bookingRepository.findById(req.body.bookingId);

        if (!booking) {
            return res.status(404).json({ msg: 'Booking not found' });
        }

        if (bookingOwnerId(booking) !== Number(req.user.id)) {
            return res.status(403).json({ msg: 'Not authorized' });
        }

        if (!isAwaitingPayment(booking)) {
            return res.status(400).json({ msg: 'Booking is not awaiting payment' });
        }

        const payableAmount = booking.grandTotal || booking.paymentBreakdown?.totalFare || booking.totalPrice;
        const existing = await paymentRepository.findByBookingId(booking.id);
        if (!existing) {
            const order = await razorpayService.createOrder(payableAmount, booking.id);
            await paymentRepository.ensurePending({
                bookingId: booking.id,
                razorpayOrderId: order.id,
                amount: payableAmount
            });
        }
        await paymentRepository.markPaid(booking.id, `dev_pay_${booking.id}`);
        const confirmed = await bookingRepository.confirmBooking(booking.id);

        res.json({ msg: 'Payment simulated (dev mode)', booking: confirmed });
    } catch (err) {
        console.error('Dev confirm error:', err.message);
        res.status(500).json({ msg: 'Failed to confirm payment' });
    }
});

module.exports = router;
