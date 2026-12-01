/**
 * Indian photo-ID format rules used on booking forms and the API.
 *
 * Aadhaar: 12 digits, first digit 2–9, last digit Verhoeff checksum.
 * PAN:     AAAAA9999A (5 letters, 4 digits, 1 letter).
 * Passport: 1 letter + 7 digits.
 * Voter ID (EPIC): 3 letters + 7 digits.
 */

const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]
];

const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]
];

const INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const PASSPORT_RE = /^[A-Z][0-9]{7}$/;
const VOTER_RE = /^[A-Z]{3}[0-9]{7}$/;

const FIELD_CONFIG = {
  Aadhaar: {
    placeholder: '12-digit Aadhaar',
    hint: 'Digits only, exactly 12. The last digit is a Verhoeff checksum.',
    maxLength: 12,
    inputMode: 'numeric',
    autoCapitalize: 'off',
    pattern: '\\d{12}'
  },
  PAN: {
    placeholder: 'ABCDE1234F',
    hint: '10 characters: 5 letters, 4 digits, 1 letter (AAAAA9999A).',
    maxLength: 10,
    inputMode: 'text',
    autoCapitalize: 'characters',
    pattern: '[A-Z]{5}[0-9]{4}[A-Z]'
  },
  Passport: {
    placeholder: 'A1234567',
    hint: 'Indian passport: 1 letter followed by 7 digits.',
    maxLength: 8,
    inputMode: 'text',
    autoCapitalize: 'characters',
    pattern: '[A-Z][0-9]{7}'
  },
  'Voter ID': {
    placeholder: 'ABC1234567',
    hint: 'Voter ID (EPIC): 3 letters followed by 7 digits.',
    maxLength: 10,
    inputMode: 'text',
    autoCapitalize: 'characters',
    pattern: '[A-Z]{3}[0-9]{7}'
  }
};

function classifyIdType(idType) {
  const type = String(idType || '').trim().toLowerCase();
  if (type === 'aadhaar' || type === 'aadhar') return 'Aadhaar';
  if (type === 'pan') return 'PAN';
  if (type === 'passport') return 'Passport';
  if (type === 'voter' || type === 'voter id' || type === 'voterid' || type === 'epic') return 'Voter ID';
  return String(idType || '').trim() || null;
}

function verhoeffValidate(num) {
  let c = 0;
  const reversed = String(num).split('').reverse();
  for (let i = 0; i < reversed.length; i += 1) {
    const n = Number(reversed[i]);
    if (!Number.isInteger(n) || n < 0 || n > 9) return false;
    c = D[c][P[i % 8][n]];
  }
  return c === 0;
}

function verhoeffCheckDigit(numWithoutCheck) {
  let c = 0;
  const reversed = String(numWithoutCheck).split('').reverse();
  for (let i = 0; i < reversed.length; i += 1) {
    c = D[c][P[(i + 1) % 8][Number(reversed[i])]];
  }
  return String(INV[c]);
}

function looksLikePlainAadhaar(value) {
  return /^\d{12}$/.test(String(value || '').replace(/\D/g, ''));
}

function looksLikePlainPan(value) {
  return PAN_RE.test(String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
}

function looksLikePlainPassport(value) {
  return PASSPORT_RE.test(String(value || '').toUpperCase().replace(/\s+/g, ''));
}

function looksLikePlainVoter(value) {
  return VOTER_RE.test(String(value || '').toUpperCase().replace(/\s+/g, ''));
}

function sanitizeAadhaar(raw) {
  return String(raw || '').replace(/\D/g, '').slice(0, 12);
}

function sanitizePatterned(raw, slots) {
  const chars = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  let out = '';
  for (const ch of chars) {
    if (out.length >= slots.length) break;
    const expect = slots[out.length];
    if (expect === 'A' && /[A-Z]/.test(ch)) out += ch;
    else if (expect === '9' && /[0-9]/.test(ch)) out += ch;
  }
  return out;
}

function sanitizeIdentityInput(idType, raw) {
  const kind = classifyIdType(idType);
  if (kind === 'Aadhaar') return sanitizeAadhaar(raw);
  if (kind === 'PAN') return sanitizePatterned(raw, 'AAAAA9999A');
  if (kind === 'Passport') return sanitizePatterned(raw, 'A9999999');
  if (kind === 'Voter ID') return sanitizePatterned(raw, 'AAA9999999');
  return String(raw || '');
}

function identityFieldConfig(idType) {
  const kind = classifyIdType(idType);
  return FIELD_CONFIG[kind] || {
    placeholder: 'ID number',
    hint: 'Select an ID type first.',
    maxLength: 20,
    inputMode: 'text',
    autoCapitalize: 'characters',
    pattern: undefined
  };
}

function isCompleteIdentityInput(idType, value) {
  const kind = classifyIdType(idType);
  const raw = String(value || '');
  if (kind === 'Aadhaar') return sanitizeAadhaar(raw).length === 12;
  if (kind === 'PAN') return sanitizeIdentityInput(kind, raw).length === 10;
  if (kind === 'Passport') return sanitizeIdentityInput(kind, raw).length === 8;
  if (kind === 'Voter ID') return sanitizeIdentityInput(kind, raw).length === 10;
  return raw.length > 0;
}

function fail(error) {
  return { ok: false, error };
}

function validateAadhaar(value) {
  const raw = String(value || '').trim();
  if (/[A-Za-z]/.test(raw) || /[^0-9\s-]/.test(raw)) {
    return fail('Aadhaar must contain digits only.');
  }
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 12) {
    return fail('Aadhaar must be exactly 12 digits.');
  }
  if (!/^[2-9]/.test(digits)) {
    return fail('Aadhaar cannot start with 0 or 1.');
  }
  if (!verhoeffValidate(digits)) {
    return fail('Enter a valid Aadhaar number. The last digit is a checksum.');
  }
  return { ok: true };
}

function validatePan(value) {
  const pan = String(value || '').toUpperCase().replace(/\s+/g, '');
  if (!PAN_RE.test(pan)) {
    return fail('PAN must be 10 characters in the format AAAAA9999A.');
  }
  return { ok: true };
}

function validatePassport(value) {
  const num = String(value || '').toUpperCase().replace(/\s+/g, '');
  if (!PASSPORT_RE.test(num)) {
    return fail('Indian passport number must be 1 letter followed by 7 digits.');
  }
  return { ok: true };
}

function validateVoterId(value) {
  const num = String(value || '').toUpperCase().replace(/\s+/g, '');
  if (!VOTER_RE.test(num)) {
    return fail('Voter ID (EPIC) must be 3 letters followed by 7 digits.');
  }
  return { ok: true };
}

function validateIdentityNumber(idType, value) {
  const kind = classifyIdType(idType);
  const raw = String(value || '').trim();
  if (!raw) return { ok: true };
  if (!kind) return fail('Select an ID type.');
  if (kind === 'Aadhaar') return validateAadhaar(raw);
  if (kind === 'PAN') return validatePan(raw);
  if (kind === 'Passport') return validatePassport(raw);
  if (kind === 'Voter ID') return validateVoterId(raw);
  return fail('Unsupported ID type.');
}

function validatePassengerIdentities(passengers) {
  const list = Array.isArray(passengers) ? passengers : [];
  for (let i = 0; i < list.length; i += 1) {
    const passenger = list[i] || {};
    const type = String(passenger.idType || '').trim();
    const number = String(passenger.idNumber || '').trim();
    if (!type && !number) continue;
    if (number && !type) {
      return fail(`Passenger ${i + 1}: select an ID type.`);
    }
    if (!number) continue;
    const result = validateIdentityNumber(type, number);
    if (!result.ok) {
      return fail(`Passenger ${i + 1}: ${result.error}`);
    }
  }
  return { ok: true };
}

module.exports = {
  classifyIdType,
  verhoeffValidate,
  verhoeffCheckDigit,
  looksLikePlainAadhaar,
  looksLikePlainPan,
  looksLikePlainPassport,
  looksLikePlainVoter,
  sanitizeIdentityInput,
  identityFieldConfig,
  isCompleteIdentityInput,
  validateIdentityNumber,
  validatePassengerIdentities
};
