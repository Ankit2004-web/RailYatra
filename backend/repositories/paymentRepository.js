const { getPool } = require('../../database/connection');

const findByBookingId = async (bookingId) => {
    try {
        const pool = await getPool();
        const result = await pool.request()
            .input('bookingId', 'Int', bookingId)
            .query('SELECT TOP 1 * FROM Payments WHERE bookingId = @bookingId ORDER BY createdAt DESC');
        return result.recordset[0] || null;
    } catch (err) {
        console.warn('Payment lookup skipped:', err.message);
        return null;
    }
};

const create = async ({ bookingId, razorpayOrderId, amount, currency = 'INR' }) => {
    const pool = await getPool();
    const result = await pool.request()
        .input('bookingId', 'Int', bookingId)
        .input('razorpayOrderId', 'NVarChar', razorpayOrderId)
        .input('amount', 'Decimal', amount)
        .input('currency', 'NVarChar', currency)
        .query(`INSERT INTO Payments (bookingId, razorpayOrderId, amount, currency, status)
                OUTPUT INSERTED.*
                VALUES (@bookingId, @razorpayOrderId, @amount, @currency, 'Pending')`);
    return result.recordset[0];
};

const ensurePending = async ({ bookingId, razorpayOrderId, amount, currency = 'INR' }) => {
    try {
        const existing = await findByBookingId(bookingId);
        if (existing && String(existing.status).toLowerCase() === 'pending') {
            if (existing.razorpayOrderId === razorpayOrderId) return existing;
            const pool = await getPool();
            await pool.request()
                .input('bookingId', 'Int', bookingId)
                .input('razorpayOrderId', 'NVarChar', razorpayOrderId)
                .input('amount', 'Decimal', amount)
                .query(`UPDATE Payments
                        SET razorpayOrderId = @razorpayOrderId, amount = @amount, updatedAt = SYSUTCDATETIME()
                        WHERE bookingId = @bookingId AND status = 'Pending'`);
            return findByBookingId(bookingId);
        }
        return await create({ bookingId, razorpayOrderId, amount, currency });
    } catch (err) {
        console.warn('Payment row save skipped:', err.message);
        const fallback = await findByBookingId(bookingId);
        return fallback;
    }
};

const markPaid = async (bookingId, razorpayPaymentId) => {
    try {
        const pool = await getPool();
        await pool.request()
            .input('bookingId', 'Int', bookingId)
            .input('razorpayPaymentId', 'NVarChar', razorpayPaymentId)
            .query(`UPDATE Payments SET status = 'Paid', razorpayPaymentId = @razorpayPaymentId, updatedAt = SYSUTCDATETIME()
                    WHERE bookingId = @bookingId AND status = 'Pending'`);
    } catch (err) {
        console.warn('Payment markPaid skipped:', err.message);
    }
};

const markFailed = async (bookingId) => {
    try {
        const pool = await getPool();
        await pool.request()
            .input('bookingId', 'Int', bookingId)
            .query(`UPDATE Payments SET status = 'Failed', updatedAt = SYSUTCDATETIME()
                    WHERE bookingId = @bookingId AND status = 'Pending'`);
    } catch (err) {
        console.warn('Payment markFailed skipped:', err.message);
    }
};

const markRefunded = async (bookingId) => {
    try {
        const pool = await getPool();
        await pool.request()
            .input('bookingId', 'Int', bookingId)
            .query(`UPDATE Payments SET status = 'Refunded', updatedAt = SYSUTCDATETIME()
                    WHERE bookingId = @bookingId AND status = 'Paid'`);
    } catch (err) {
        console.warn('Payment markRefunded skipped:', err.message);
    }
};

module.exports = {
    create,
    ensurePending,
    findByBookingId,
    markPaid,
    markFailed,
    markRefunded
};
