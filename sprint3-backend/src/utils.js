const crypto = require('crypto');

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// Forwards rejected promises from async route handlers to the error middleware.
const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseId(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw new HttpError(400, `Invalid ${name}`);
  }
  return n;
}

// No 0/O/1/I so codes are easy to read out loud.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomCode(length) {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  }
  return out;
}

const generateBookingReference = () => randomCode(6);

function generateReceiptNumber() {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `RCP-${d}-${randomCode(10)}`;
}

// UI-04: optional free text, up to 1000 characters. Empty means "none".
function parseAccessibilityNotes(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new HttpError(400, 'accessibilityNotes must be text');
  const trimmed = value.trim();
  if (trimmed.length > 1000) throw new HttpError(400, 'accessibilityNotes must be at most 1000 characters');
  return trimmed === '' ? null : trimmed;
}

// REP-06: optional date of birth, 'YYYY-MM-DD', a real past date. Empty/null clears it.
function parseDateOfBirth(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, 'dateOfBirth must be in the format YYYY-MM-DD');
  }
  const d = new Date(`${value}T00:00:00Z`);
  if (isNaN(d) || d.toISOString().slice(0, 10) !== value) throw new HttpError(400, 'dateOfBirth is not a real date');
  if (d > new Date()) throw new HttpError(400, 'dateOfBirth cannot be in the future');
  if (d.getUTCFullYear() < 1900) throw new HttpError(400, 'dateOfBirth is too far in the past');
  return value;
}

// REP-04: one CSV cell. Quotes values that need it and neutralises spreadsheet formulas
// (a cell starting with = + - @ would otherwise run as a formula when opened in Excel).
function csvCell(value) {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const round2 = (n) => Math.round(Number(n) * 100) / 100;

module.exports = {
  parseDateOfBirth,
  csvCell,
  round2,
  parseAccessibilityNotes,
  HttpError,
  asyncHandler,
  EMAIL_RE,
  parseId,
  generateBookingReference,
  generateReceiptNumber,
};
