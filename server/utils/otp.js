import crypto from 'node:crypto';

export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_RESENDS = 5;

function getOtpHmacSecret() {
  return process.env.OTP_SECRET || process.env.JWT_SECRET || 'dev-otp-secret-please-change-in-production';
}

/**
 * Generate a cryptographically random 6-digit numeric OTP.
 */
export function generateSixDigitOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

/**
 * Compute deterministic keyed HMAC-SHA256 digest binding the OTP to a specific email.
 * Never store plaintext OTP codes in MongoDB.
 */
export function hashOtp(email, otp) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanOtp = String(otp || '').trim();
  return crypto
    .createHmac('sha256', getOtpHmacSecret())
    .update(`${cleanEmail}:${cleanOtp}`)
    .digest('hex');
}

/**
 * Timing-safe verification of a candidate OTP against a stored hex digest.
 */
export function verifyOtpHash(email, candidateOtp, storedHexHash) {
  if (!storedHexHash || !/^\d{6}$/.test(String(candidateOtp || '').trim())) {
    return false;
  }
  const candidateHex = hashOtp(email, candidateOtp);
  const a = Buffer.from(candidateHex, 'hex');
  const b = Buffer.from(String(storedHexHash), 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
