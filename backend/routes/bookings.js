const express = require('express');
const router = express.Router();
const { getPool } = require('../../database/connection');
const auth = require('../middleware/auth');
const admin = require('../middleware/admin');
const validate = require('../middleware/validate');
const validateCaptcha = require('../middleware/captcha');
const { consumeChallenge } = require('../services/captchaService');
const { bookingLimiter } = require('../middleware/rateLimit');
const idempotencyMiddleware = require('../middleware/idempotency');
const auditLogger = require('../middleware/auditLogger');
const { tatkalGate } = require('../middleware/tatkalGate');
const { bookingRules, updateBookingRules } = require('../validators/bookingValidator');
const bookingRepository = require('../repositories/bookingRepository');
const trainRepository = require('../repositories/trainRepository');
const trainClassRepository = require('../repositories/trainClassRepository');
const trainStopRepository = require('../repositories/trainStopRepository');
const seatRepository = require('../repositories/seatRepository');
const stationRepository = require('../repositories/stationRepository');
const { calculateBookingFare } = require('../utils/fare');
const { calculatePaymentBreakdown } = require('../utils/paymentBreakdown');
const { calculateClassFare } = require('../utils/irctcFareTable2025');
const runningDayService = require('../services/runningDayService');
const { validateAdvanceBookingDate } = require('../utils/bookingPolicy');
const { evaluateBookingRules, describeBookingWindows } = require('../utils/irctcRules');
const { looksLikePlainIdentity } = require('../utils/identityPrivacy');
const identityVaultRepository = require('../repositories/identityVaultRepository');
const identityConsentRepository = require('../repositories/identityConsentRepository');
const otpService = require('../services/otpService');
const userRepository = require('../repositories/userRepository');
const {
    calculateMealTotal,
    normalizePassengerFoodPreferences,
    trainProvidesMeals
} = require('../utils/mealService');
const { persistMissingClassForBooking } = require('../services/trainClassSynthesisService');
const { VALID_QUOTAS } = require('../utils/quota');
const { generateTicketPdf, mapPassengerPnrFields } = require('../services/ticketService');

router.get('/pnr/:pnr', async (req, res) => {
    try {
        let booking = await bookingRepository.findByPnr(req.params.pnr.trim());

        if (!booking) {
            return res.status(404).json({ msg: 'No booking found for this PNR' });
        }

        if (booking.status === 'Confirmed') {
            await bookingRepository.ensureConfirmedBookingHasSeats(booking.id);
            booking = await bookingRepository.findByPnr(req.params.pnr.trim());
        }

        res.json({
            pnrNumber: booking.pnrNumber,
            status: booking.status,
            journeyDate: booking.journeyDate,
            bookingDate: booking.bookingDate,
            classCode: booking.classCode,
            className: booking.className,
            bookingType: booking.bookingType,
            paymentStatus: booking.paymentStatus,
            waitlistPosition: booking.waitlistPosition,
            quota: booking.quota,
            totalPrice: booking.totalPrice,
            grandTotal: booking.grandTotal,
            paymentBreakdown: booking.paymentBreakdown,
            boarding: booking.boarding,
            alighting: booking.alighting,
            seatNumbers: booking.seatNumbers,
            train: booking.train,
            passengers: (booking.passengers || []).map((p, index) => ({
                name: p.name,
                age: p.age,
                gender: p.gender,
                berthPreference: p.berthPreference || null,
                passengerStatus: p.passengerStatus || p.status,
                ...mapPassengerPnrFields(booking, p, index)
            }))
        });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error' });
    }
});

router.get('/', auth, async (req, res) => {
    try {
        const bookings = await bookingRepository.findByUserId(req.user.id);
        res.json(bookings);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error' });
    }
});

router.get('/all', auth, admin, async (req, res) => {
    try {
        const bookings = await bookingRepository.findAll();
        res.json(bookings);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error' });
    }
});

router.get('/rules', auth, async (req, res) => {
    try {
        const user = await userRepository.findById(req.user.id);
        const monthlyTicketCount = await bookingRepository.countMonthlyTickets(req.user.id);
        const snapshot = describeBookingWindows({
            journeyDate: req.query.journeyDate,
            classCode: req.query.classCode,
            departureTime: req.query.departureTime,
            bookingType: req.query.bookingType || 'General',
            user,
            monthlyTicketCount
        });
        res.json(snapshot);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error' });
    }
});

router.get('/:id/refund-preview', auth, async (req, res) => {
    try {
        const result = await bookingRepository.getRefundPreview(
            req.params.id,
            req.user.id,
            req.user.isAdmin
        );

        if (result.error) {
            return res.status(result.status).json({ msg: result.error });
        }

        res.json(result.refund);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error' });
    }
});

router.get('/:id/ticket', auth, async (req, res) => {
    try {
        const booking = await bookingRepository.findById(req.params.id);

        if (!booking) {
            return res.status(404).json({ msg: 'Booking not found' });
        }

        if (booking.user.id !== req.user.id && !req.user.isAdmin) {
            return res.status(403).json({ msg: 'Not authorized to download this ticket' });
        }

        if (booking.status !== 'Confirmed') {
            return res.status(400).json({ msg: 'E-ticket is available only for confirmed bookings' });
        }

        await bookingRepository.ensureConfirmedBookingHasSeats(booking.id);
        const ticketBooking = await bookingRepository.findById(booking.id);

        const pdfBuffer = await generateTicketPdf(ticketBooking);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="ticket-${booking.pnrNumber}.pdf"`);
        res.send(pdfBuffer);
    } catch (err) {
        console.error(err.message);
        if (err.message?.includes('seat')) {
            return res.status(400).json({ msg: err.message });
        }
        res.status(500).json({ msg: 'Server error generating ticket' });
    }
});

router.get('/:id/status', auth, async (req, res) => {
    try {
        const booking = await bookingRepository.findById(req.params.id);
        if (!booking) return res.status(404).json({ msg: 'Booking not found' });
        if (booking.user.id !== req.user.id && !req.user.isAdmin) {
            return res.status(403).json({ msg: 'Not authorized' });
        }
        res.json({
            id: booking.id,
            status: booking.status,
            paymentStatus: booking.paymentStatus,
            pnrNumber: booking.pnrNumber,
            paymentHoldExpiresAt: booking.paymentHoldExpiresAt
        });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error' });
    }
});

router.get('/:id', auth, async (req, res) => {
    try {
        const booking = await bookingRepository.findById(req.params.id);

        if (!booking) {
            return res.status(404).json({ msg: 'Booking not found' });
        }

        if (booking.user.id !== req.user.id && !req.user.isAdmin) {
            return res.status(403).json({ msg: 'Not authorized to view this booking' });
        }

        res.json(booking);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error' });
    }
});

router.post('/', auth, bookingLimiter, idempotencyMiddleware('/api/bookings'), tatkalGate, bookingRules, validate, validateCaptcha.hold, auditLogger('booking.create', 'booking'), async (req, res) => {
    const {
        trainId,
        passengers,
        journeyDate,
        classCode,
        seatNumbers,
        bookingType = 'General',
        joinWaitlist = false,
        joinRac = false,
        quota = 'General',
        fromStopSequence,
        toStopSequence,
        fromStationId,
        toStationId,
        fromStationCode,
        toStationCode,
        aadhaarOtpId,
        aadhaarOtp,
        identityConsent,
        saveIdentity
    } = req.body;

    try {
        const train = await trainRepository.findById(trainId);
        if (!train) {
            return res.status(404).json({ msg: 'Train not found' });
        }

        let resolvedFromStationId = fromStationId ? Number(fromStationId) : null;
        let resolvedToStationId = toStationId ? Number(toStationId) : null;

        if (!resolvedFromStationId && fromStationCode) {
            const fromStation = await stationRepository.findByCode(String(fromStationCode).trim().toUpperCase());
            resolvedFromStationId = fromStation?.id || null;
        }

        if (!resolvedToStationId && toStationCode) {
            const toStation = await stationRepository.findByCode(String(toStationCode).trim().toUpperCase());
            resolvedToStationId = toStation?.id || null;
        }

        const trainClassFromTrain = (train.classes || []).find((c) => c.classCode === classCode);
        let trainClass = await trainClassRepository.findByTrainAndCode(trainId, classCode);
        if (!trainClass && trainClassFromTrain) {
            try {
                trainClass = await persistMissingClassForBooking(trainId, classCode, train);
            } catch (classErr) {
                console.warn('Could not persist missing train class:', classErr.message);
                trainClass = trainClassFromTrain;
            }
        }
        if (!trainClass) {
            return res.status(400).json({ msg: 'Selected class not available for this train' });
        }

        const mealsAvailable = trainProvidesMeals(train.trainName, train.trainTypeCode, classCode);
        const normalizedPassengers = normalizePassengerFoodPreferences(passengers, mealsAvailable);

        if (req.body.idImage || req.body.idDocument || req.body.aadhaarQr || req.body.passportScan) {
            return res.status(400).json({
                msg: 'Do not upload Aadhaar, PAN, passport, or Voter ID images or QR codes. Enter the number only, or use DigiLocker. Aadhaar QR codes contain unmasked data and are not accepted.'
            });
        }

        if (!VALID_QUOTAS.includes(quota)) {
            return res.status(400).json({ msg: 'Invalid quota type' });
        }

        const advanceCheck = validateAdvanceBookingDate(journeyDate);
        if (advanceCheck.error) {
            return res.status(advanceCheck.status).json({ msg: advanceCheck.error });
        }

        const user = await userRepository.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ msg: 'User not found' });
        }

        const isTatkal = bookingType === 'Tatkal' || quota === 'Tatkal' || quota === 'PremiumTatkal';
        let aadhaarOtpOk = false;
        if (isTatkal) {
            aadhaarOtpOk = otpService.verifyOtp(aadhaarOtpId, aadhaarOtp, user.phone);
            if (aadhaarOtpOk && !user.aadhaarVerified) {
                await userRepository.setAadhaarVerified(user.id, true);
                user.aadhaarVerified = true;
            }
        }

        let monthlyTicketCount = 0;
        try {
            monthlyTicketCount = await bookingRepository.countMonthlyTickets(req.user.id);
        } catch (countErr) {
            console.warn('Monthly ticket count skipped:', countErr.message);
        }
        const rules = evaluateBookingRules({
            journeyDate: advanceCheck.journeyDate,
            bookingType,
            quota,
            classCode,
            passengers: normalizedPassengers,
            user,
            departureTime: train.departureTime,
            monthlyTicketCount,
            aadhaarOtpOk,
            now: new Date()
        });
        if (rules.error) {
            return res.status(rules.status || 400).json({ msg: rules.error });
        }

        const hasPlainId = normalizedPassengers.some((p) => looksLikePlainIdentity(p.idType, p.idNumber));
        const saveForLater = saveIdentity === true;
        if (hasPlainId) {
            const consentOk = identityConsent?.granted === true || identityConsent?.granted === 'true';
            if (!consentOk) {
                return res.status(400).json({
                    msg: 'Provide explicit identity consent before sending Aadhaar, PAN, Passport, or Voter ID. Consent cannot be bundled into Terms & Conditions or pre-ticked.'
                });
            }
            const purpose = isTatkal ? 'tatkal_verification' : 'journey_id_proof';
            await identityConsentRepository.grant(req.user.id, {
                purpose,
                documentType: normalizedPassengers.find((p) => p.idType)?.idType || null
            });
            if (saveForLater) {
                await identityConsentRepository.grant(req.user.id, { purpose: 'saved_passenger_id' });
            }
        }

        const storedPassengers = hasPlainId
            ? await identityVaultRepository.protectPassengerIdentities(req.user.id, normalizedPassengers, {
                purpose: isTatkal ? 'tatkal_verification' : 'journey_id_proof',
                saveForLater
            })
            : normalizedPassengers;

        const pool = await getPool();
        let runningDayRows = [];
        try {
            const runningDaysResult = await pool.request()
                .input('trainId', 'Int', trainId)
                .query('SELECT dayOfWeek FROM TrainRunningDays WHERE trainId = @trainId AND runs = 1 ORDER BY dayOfWeek');
            runningDayRows = runningDaysResult.recordset || [];
        } catch (runningErr) {
            console.warn('Train running days lookup skipped:', runningErr.message);
        }
        const runningDayList = runningDayService.effectiveRunningDays(
            train.runningDays,
            runningDayRows.map((row) => row.dayOfWeek)
        );

        let segmentDistanceKm = Number(train.distance) || 0;
        let fromDepartureDayOffset = 0;
        if (resolvedFromStationId && resolvedToStationId) {
            try {
                const segment = await trainStopRepository.getSegmentMetrics(
                    trainId,
                    resolvedFromStationId,
                    resolvedToStationId
                );
                if (segment) {
                    segmentDistanceKm = segment.distanceKm;
                    fromDepartureDayOffset = segment.fromDepartureDayOffset;
                }
            } catch (segmentErr) {
                console.warn('Segment metrics lookup skipped:', segmentErr.message);
            }
        }

        if (!runningDayService.trainRunsOnBoardingDate(
            advanceCheck.journeyDate,
            fromDepartureDayOffset,
            runningDayList
        )) {
            return res.status(400).json({
                msg: `Train ${train.trainNumber} does not run on the selected date (${runningDayService.runningDaysLabel(runningDayList)}).`
            });
        }

        const perPassengerBaseFare = calculateClassFare({
            distanceKm: segmentDistanceKm,
            classCode,
            trainTypeCode: train.trainTypeCode,
            trainName: train.trainName,
            journeyDate: advanceCheck.journeyDate
        });

        const fareResult = calculateBookingFare({
            basePrice: perPassengerBaseFare,
            bookingType,
            quota,
            passengers: normalizedPassengers,
            journeyDate: advanceCheck.journeyDate
        });

        if (fareResult.error) {
            return res.status(fareResult.status).json({ msg: fareResult.error });
        }

        const ticketFare = fareResult.totalPrice;
        const mealFare = mealsAvailable ? calculateMealTotal(normalizedPassengers) : 0;
        const paymentBreakdown = calculatePaymentBreakdown({
            ticketFare,
            passengerCount: normalizedPassengers.length,
            mealFare
        });

        const result = await bookingRepository.createBooking({
            userId: req.user.id,
            trainId,
            passengers: storedPassengers,
            journeyDate: advanceCheck.journeyDate,
            totalPrice: ticketFare,
            paymentBreakdown: JSON.stringify(paymentBreakdown),
            grandTotal: paymentBreakdown.totalFare,
            seatNumbers: seatNumbers || [],
            classCode,
            bookingType,
            joinWaitlist: Boolean(joinWaitlist),
            joinRac: Boolean(joinRac),
            quota,
            fromStopSequence: fromStopSequence ? Number(fromStopSequence) : undefined,
            toStopSequence: toStopSequence ? Number(toStopSequence) : undefined,
            fromStationId: resolvedFromStationId || undefined,
            toStationId: resolvedToStationId || undefined
        });

        if (result.error) {
            return res.status(result.status).json({ msg: result.error });
        }

        if (!result.booking?.id) {
            return res.status(500).json({ msg: 'Booking was created but could not be loaded. Open My Bookings to pay.' });
        }

        consumeChallenge(req.body.captchaId);
        res.status(201).json(result.booking);
    } catch (err) {
        console.error('Booking creation error:', err);
        const detail = err.message || 'Unknown error';
        let msg = 'Could not create the booking. Please try again.';
        if (/no such table|invalid object name|cannot find the object|no such column/i.test(detail)) {
            msg = 'Database is missing a required table or column. Redeploy or restart the server and try again.';
        } else if (/UNIQUE|duplicate|constraint failed/i.test(detail)) {
            msg = 'This booking looks like a duplicate. Check My Bookings or try a different passenger name.';
        } else if (/seat/i.test(detail)) {
            msg = 'Could not assign seats for this train. Try another class or date.';
        } else if (/out of memory|heap/i.test(detail)) {
            msg = 'The server ran out of memory while assigning seats. Try again in a moment.';
        }
        res.status(500).json({
            msg,
            detail: process.env.NODE_ENV === 'production' ? undefined : detail
        });
    }
});

router.delete('/:id/passengers/:passengerId', auth, auditLogger('booking.partial_cancel', 'booking'), async (req, res) => {
    try {
        const result = await bookingRepository.cancelPassenger(
            req.params.id,
            req.params.passengerId,
            req.user.id,
            req.user.isAdmin
        );
        if (result.error) return res.status(result.status).json({ msg: result.error });
        const booking = await bookingRepository.findById(req.params.id);
        res.json({ msg: 'Passenger removed from booking', booking });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error' });
    }
});

router.delete('/:id/pending', auth, async (req, res) => {
    try {
        const result = await bookingRepository.deletePendingBooking(
            req.params.id,
            req.user.id,
            req.user.isAdmin
        );

        if (result.error) {
            return res.status(result.status).json({ msg: result.error });
        }

        res.json({ msg: 'Pending booking removed' });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error' });
    }
});

router.put('/:id', auth, auditLogger('booking.update', 'booking'), updateBookingRules, validate, async (req, res) => {
    const { status } = req.body;

    try {
        const result = await bookingRepository.updateStatus(
            req.params.id,
            status,
            req.user.id,
            req.user.isAdmin,
            { cause: req.body.cause }
        );

        if (result.error) {
            return res.status(result.status).json({ msg: result.error });
        }

        res.json({
            booking: result.booking,
            refund: result.refund || null
        });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error' });
    }
});

module.exports = router;
