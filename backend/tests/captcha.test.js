const test = require('node:test');
const assert = require('node:assert/strict');
const { createChallenge, verifyChallenge, consumeChallenge } = require('../services/captchaService');

function decodeSvg(image) {
    const payload = image.split(',')[1] || '';
    if (image.includes('base64,')) {
        return Buffer.from(payload, 'base64').toString('utf8');
    }
    return decodeURIComponent(payload);
}

test('image captcha verifies matching text case-insensitively', () => {
    const challenge = createChallenge();
    assert.ok(challenge.captchaId);
    assert.match(challenge.image, /image\/svg\+xml/);
    const svg = decodeSvg(challenge.image);
    assert.match(svg, /height="72"/);
    assert.match(svg, /width="520"/);
    assert.ok(!svg.includes('object-fit'));
    assert.ok(challenge.devAnswer);
    assert.equal(verifyChallenge(challenge.captchaId, challenge.devAnswer.toLowerCase()), true);
});

test('image captcha spreads characters across the full canvas', () => {
    const challenge = createChallenge();
    const svg = decodeSvg(challenge.image);
    const xs = [...svg.matchAll(/<text x="(\d+)"/g)].map((match) => Number(match[1]));
    assert.equal(xs.length, 5);
    assert.ok(xs[0] <= 40, `first letter should be near the left edge, got ${xs[0]}`);
    assert.ok(xs[xs.length - 1] >= 480, `last letter should be near the right edge, got ${xs[xs.length - 1]}`);
});

test('image captcha rejects a wrong answer but keeps the challenge', () => {
    const challenge = createChallenge();
    assert.equal(verifyChallenge(challenge.captchaId, 'XXXXX'), false);
    assert.equal(verifyChallenge(challenge.captchaId, challenge.devAnswer), true);
});

test('image captcha cannot be reused after success', () => {
    const challenge = createChallenge();
    assert.equal(verifyChallenge(challenge.captchaId, challenge.devAnswer), true);
    assert.equal(verifyChallenge(challenge.captchaId, challenge.devAnswer), false);
});

test('image captcha can be verified without consuming until success', () => {
    const challenge = createChallenge();
    assert.equal(verifyChallenge(challenge.captchaId, challenge.devAnswer, { consume: false }), true);
    assert.equal(verifyChallenge(challenge.captchaId, challenge.devAnswer, { consume: false }), true);
    consumeChallenge(challenge.captchaId);
    assert.equal(verifyChallenge(challenge.captchaId, challenge.devAnswer), false);
});
