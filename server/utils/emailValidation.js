import dns from 'node:dns/promises';

const LOCAL_PART_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^[a-z]{2,63}$/;

const TRANSIENT_DNS_CODES = new Set([
  'EAI_AGAIN',
  'ETIMEOUT',
  'ETIMEDOUT',
  'ESERVFAIL',
  'ECONNREFUSED',
  'ERR_DNS_TIMEOUT',
]);

/**
 * Normalize an email address for storage, lookup, and validation.
 */
export function normalizeEmail(rawEmail) {
  return typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
}

/**
 * Validate strict RFC-5321/5322 compatible email syntax:
 * - Bounded lengths (total <= 254, local <= 64, domain <= 253)
 * - No leading/trailing/consecutive dots
 * - Multi-label domain with valid hostname labels and alphabetic TLD (>= 2 chars)
 */
export function isValidEmailSyntax(rawEmail) {
  const email = normalizeEmail(rawEmail);
  if (!email || email.length > 254) return false;

  const parts = email.split('@');
  if (parts.length !== 2) return false;

  const [local, domain] = parts;
  if (!local || local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return false;
  }
  if (!LOCAL_PART_RE.test(local)) return false;

  if (!domain || domain.length > 253 || domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) {
    return false;
  }

  const labels = domain.split('.');
  if (labels.length < 2) return false;
  if (!labels.every(label => DOMAIN_LABEL_RE.test(label))) return false;

  const tld = labels[labels.length - 1];
  return TLD_RE.test(tld);
}

async function withTimeout(promise, ms) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => {
          const err = new Error('DNS lookup timed out.');
          err.code = 'ERR_DNS_TIMEOUT';
          reject(err);
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Verify via DNS MX records (with A-record fallback on ENODATA) that an email's
 * domain exists and accepts email. Gracefully bypasses transient offline/DNS errors
 * so temporary network issues never lock out legitimate users.
 */
export async function verifyEmailDomain(domain, { resolver = dns, timeoutMs = 2500 } = {}) {
  try {
    const records = await withTimeout(resolver.resolveMx(domain), timeoutMs);
    const hasMailServer =
      Array.isArray(records) &&
      records.some(r => typeof r?.exchange === 'string' && r.exchange.trim() !== '' && r.exchange.trim() !== '.');

    if (!hasMailServer) {
      return { valid: false, reason: 'This email domain does not accept incoming emails.' };
    }
    return { valid: true, method: 'mx' };
  } catch (err) {
    if (err?.code === 'ENOTFOUND') {
      return { valid: false, reason: 'Email domain does not exist. Please check for typos.' };
    }

    if (err?.code === 'ENODATA') {
      // RFC 5321 fallback: check A record if no explicit MX record exists
      try {
        const aRecords = await withTimeout(resolver.resolve4(domain), timeoutMs);
        if (Array.isArray(aRecords) && aRecords.length > 0) {
          return { valid: true, method: 'a_fallback' };
        }
        return { valid: false, reason: 'Email domain has no active mail server records.' };
      } catch (aErr) {
        if (aErr?.code === 'ENOTFOUND' || aErr?.code === 'ENODATA') {
          return { valid: false, reason: 'Email domain has no active mail server records.' };
        }
        if (TRANSIENT_DNS_CODES.has(aErr?.code)) {
          return { valid: true, skipped: true, reason: aErr.code };
        }
      }
    }

    if (TRANSIENT_DNS_CODES.has(err?.code)) {
      return { valid: true, skipped: true, reason: err.code };
    }

    return { valid: true, skipped: true, reason: err?.code || 'DNS_CHECK_SKIPPED' };
  }
}

/**
 * Complete email validation helper for registration endpoints.
 * Enforces strict syntax always, and checks DNS MX records unless disabled or running in test mode.
 */
export async function validateEmailForSignup(rawEmail, options = {}) {
  const email = normalizeEmail(rawEmail);
  if (!isValidEmailSyntax(email)) {
    return { valid: false, email, reason: 'Please enter a valid email address.' };
  }

  const shouldCheckMx =
    options.checkMx ??
    (process.env.VERIFY_EMAIL_MX === 'true' ||
      (process.env.VERIFY_EMAIL_MX !== 'false' && process.env.NODE_ENV !== 'test'));

  if (!shouldCheckMx) {
    return { valid: true, email, method: 'syntax' };
  }

  const domain = email.split('@')[1];
  const mxResult = await verifyEmailDomain(domain, options);
  if (!mxResult.valid) {
    return { valid: false, email, reason: mxResult.reason };
  }

  return { valid: true, email, method: mxResult.method || 'mx', skippedMx: Boolean(mxResult.skipped) };
}
