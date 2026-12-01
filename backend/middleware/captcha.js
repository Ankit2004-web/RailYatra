const { verifyChallenge } = require('../services/captchaService');

const createCaptchaMiddleware = ({ consume = true } = {}) => (req, res, next) => {
    const { captchaId, captchaAnswer } = req.body;

    if (!verifyChallenge(captchaId, captchaAnswer, { consume })) {
        return res.status(400).json({ msg: 'Invalid or expired captcha. Please try again.' });
    }

    next();
};

const validateCaptcha = createCaptchaMiddleware({ consume: true });
validateCaptcha.hold = createCaptchaMiddleware({ consume: false });

module.exports = validateCaptcha;
