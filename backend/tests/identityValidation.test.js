const test = require('node:test');
const assert = require('node:assert/strict');
const {
    verhoeffValidate,
    verhoeffCheckDigit,
    sanitizeIdentityInput,
    validateIdentityNumber,
    validatePassengerIdentities
} = require('../../shared/identityValidation');

const VALID_AADHAAR = '234123412346';

test('Aadhaar accepts 12 digits with a valid Verhoeff checksum', () => {
    assert.equal(verhoeffValidate(VALID_AADHAAR), true);
    assert.equal(validateIdentityNumber('Aadhaar', VALID_AADHAAR).ok, true);
    assert.equal(validateIdentityNumber('Aadhaar', '2341 2341 2346').ok, true);
});

test('Aadhaar rejects letters, extra digits, and a bad checksum', () => {
    assert.equal(validateIdentityNumber('Aadhaar', '1chjcthccr,ci7,cmjycummccym').error, 'Aadhaar must contain digits only.');
    assert.equal(validateIdentityNumber('Aadhaar', '2341234123467').error, 'Aadhaar must be exactly 12 digits.');
    assert.equal(validateIdentityNumber('Aadhaar', '123412341234').error, 'Aadhaar cannot start with 0 or 1.');
    const badChecksum = VALID_AADHAAR.slice(0, 11) + (VALID_AADHAAR[11] === '6' ? '7' : '6');
    assert.match(validateIdentityNumber('Aadhaar', badChecksum).error, /checksum/i);
});

test('Aadhaar input sanitizer keeps digits only and caps at 12', () => {
    assert.equal(sanitizeIdentityInput('Aadhaar', '1chjcthccr,ci7,cmjycummccym'), '17');
    assert.equal(sanitizeIdentityInput('Aadhaar', '234123412346999'), '234123412346');
});

test('PAN must be AAAAA9999A', () => {
    assert.equal(validateIdentityNumber('PAN', 'ABCDE1234F').ok, true);
    assert.equal(validateIdentityNumber('PAN', 'abcde1234f').ok, true);
    assert.match(validateIdentityNumber('PAN', 'ABCDE12345').error, /AAAAA9999A/);
    assert.match(validateIdentityNumber('PAN', 'ABCD1234EF').error, /AAAAA9999A/);
    assert.equal(sanitizeIdentityInput('PAN', 'abc1de1234f'), 'ABCDE1234F');
});

test('Passport must be one letter and seven digits', () => {
    assert.equal(validateIdentityNumber('Passport', 'A1234567').ok, true);
    assert.equal(validateIdentityNumber('Passport', 'a1234567').ok, true);
    assert.match(validateIdentityNumber('Passport', 'AB123456').error, /1 letter followed by 7 digits/);
    assert.match(validateIdentityNumber('Passport', 'A12345678').error, /1 letter followed by 7 digits/);
    assert.equal(sanitizeIdentityInput('Passport', 'a12b3456789'), 'A1234567');
});

test('Voter ID EPIC must be three letters and seven digits', () => {
    assert.equal(validateIdentityNumber('Voter ID', 'ABC1234567').ok, true);
    assert.match(validateIdentityNumber('Voter ID', 'AB12345678').error, /3 letters followed by 7 digits/);
    assert.match(validateIdentityNumber('Voter ID', 'ABCD123456').error, /3 letters followed by 7 digits/);
    assert.equal(sanitizeIdentityInput('Voter ID', 'ab12c1234567890'), 'ABC1234567');
});

test('passenger identity list reports which traveller failed', () => {
    const result = validatePassengerIdentities([
        { idType: 'Aadhaar', idNumber: VALID_AADHAAR },
        { idType: 'PAN', idNumber: 'NOTAPAN' }
    ]);
    assert.equal(result.ok, false);
    assert.match(result.error, /Passenger 2/);
    assert.equal(validatePassengerIdentities([{ name: 'Asha' }]).ok, true);
});

test('Verhoeff check digit makes a valid Aadhaar body', () => {
    const body = '49911866584';
    const full = body + verhoeffCheckDigit(body);
    assert.equal(full.length, 12);
    assert.equal(verhoeffValidate(full), true);
});
