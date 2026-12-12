import dns from 'node:dns/promises';

const LOCAL_PART_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^[a-z]{2,63}$/;

const RESERVED_OR_DISPOSABLE_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'localhost.com',
  'mailinator.com',
  'tempmail.com',
  'temp-mail.org',
  '10minutemail.com',
  'guerrillamail.com',
  'yopmail.com',
  'trashmail.com',
  'fakeinbox.com',
  'sharklasers.com',
  'dispostable.com',
  'getnada.com',
]);

const COMMON_DOMAIN_TYPOS = {
  'gamil.com': 'gmail.com',
  'gmial.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahho.com': 'yahoo.com',
  'yhaoo.com': 'yahoo.com',
  'outllok.com': 'outlook.com',
  'outlok.com': 'outlook.com',
  'hotmial.com': 'hotmail.com',
  'hotmal.com': 'hotmail.com',
};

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

/**
 * Reject known typo, reserved, and disposable email domains locally before DNS lookup.
 */
export function checkDomainPolicy(domain) {
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (cleanDomain.endsWith('.invalid') || cleanDomain.endsWith('.local') || cleanDomain.endsWith('.test') || cleanDomain.endsWith('.example')) {
    return { valid: false, reason: 'Please use a real, active email domain.' };
  }
  if (COMMON_DOMAIN_TYPOS[cleanDomain]) {
    return {
      valid: false,
      reason: `Unrecognized email domain "${cleanDomain}". Did you mean "${COMMON_DOMAIN_TYPOS[cleanDomain]}"?`,
    };
  }
  if (RESERVED_OR_DISPOSABLE_DOMAINS.has(cleanDomain)) {
    return { valid: false, reason: 'Disposable or placeholder email domains are not allowed.' };
  }
  return { valid: true };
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

async function lookupMxViaDoh(domain, fetchFn, timeoutMs) {
  if (typeof fetchFn !== 'function') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchFn(
      `https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=MX`,
      { headers: { Accept: 'application/dns-json' }, signal: controller.signal }
    );
    if (!resp.ok) return null;
    const json = await resp.json();
    if (json.Status === 3) {
      return { valid: false, reason: 'Email domain does not exist. Please check for typos.' };
    }
    const answers = Array.isArray(json.Answer) ? json.Answer : [];
    const hasMx = answers.some(a => {
      if (a?.type !== 15 || typeof a.data !== 'string') return false;
      const parts = a.data.trim().split(/\s+/);
      const exchange = parts[parts.length - 1] || '';
      return Boolean(exchange && exchange !== '.');
    });
    if (!hasMx) {
      return { valid: false, reason: 'Email domain has no active mail server (MX) records.' };
    }
    return { valid: true, method: 'doh_mx' };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Verify strictly via DNS MX records (with DNS-over-HTTPS fallback when UDP DNS fails)
 * that an email's domain exists and accepts incoming email.
 */
export async function verifyEmailDomain(domain, { resolver = dns, fetchFn = globalThis.fetch, timeoutMs = 2500 } = {}) {
  const policy = checkDomainPolicy(domain);
  if (!policy.valid) return policy;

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
      return { valid: false, reason: 'Email domain has no active mail server (MX) records.' };
    }

    if (TRANSIENT_DNS_CODES.has(err?.code)) {
      const dohResult = await lookupMxViaDoh(domain, fetchFn, timeoutMs);
      if (dohResult) return dohResult;
      return { valid: true, skipped: true, reason: err.code };
    }

    const dohResult = await lookupMxViaDoh(domain, fetchFn, timeoutMs);
    if (dohResult) return dohResult;
    return { valid: true, skipped: true, reason: err?.code || 'DNS_CHECK_SKIPPED' };
  }
}

/**
 * Complete email validation helper for registration endpoints.
 * Enforces strict syntax + domain policy always, and verifies DNS MX records unless disabled or running in test mode.
 */
export async function validateEmailForSignup(rawEmail, options = {}) {
  const email = normalizeEmail(rawEmail);
  if (!isValidEmailSyntax(email)) {
    return { valid: false, email, reason: 'Please enter a valid email address.' };
  }

  const domain = email.split('@')[1];
  const policy = checkDomainPolicy(domain);
  if (!policy.valid) {
    return { valid: false, email, reason: policy.reason };
  }

  const shouldCheckMx =
    options.checkMx ??
    (process.env.VERIFY_EMAIL_MX === 'true' ||
      (process.env.VERIFY_EMAIL_MX !== 'false' && process.env.NODE_ENV !== 'test'));

  if (!shouldCheckMx) {
    return { valid: true, email, method: 'policy_and_syntax' };
  }

  const mxResult = await verifyEmailDomain(domain, options);
  if (!mxResult.valid) {
    return { valid: false, email, reason: mxResult.reason };
  }

  return { valid: true, email, method: mxResult.method || 'mx', skippedMx: Boolean(mxResult.skipped) };
}
