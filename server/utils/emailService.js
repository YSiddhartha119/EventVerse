const capturedByEmail = new Map();

export function clearCapturedEmails() {
  capturedByEmail.clear();
}

export function getCapturedOtp(email) {
  const key = String(email || '').trim().toLowerCase();
  return capturedByEmail.get(key)?.otp || null;
}

export function resolveEmailProvider() {
  if (process.env.EMAIL_PROVIDER === 'memory' || process.env.NODE_ENV === 'test') {
    return 'memory';
  }
  if (process.env.BREVO_API_KEY) return 'brevo';
  if (process.env.RESEND_API_KEY) return 'resend';
  if (process.env.NODE_ENV !== 'production') return 'console';
  return 'unconfigured';
}

function buildVerificationEmail({ name, otp, expiresMinutes }) {
  const safeName = String(name || 'there').replace(/[<>]/g, '');
  const subject = `${otp} is your EventVerse verification code`;
  const text = [
    `Hi ${safeName},`,
    '',
    `Your EventVerse verification code is: ${otp}`,
    `It expires in ${expiresMinutes} minutes.`,
    '',
    'If you did not request this code, you can safely ignore this email.',
  ].join('\n');

  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;background:#0f111a;color:#f4f4f8;border-radius:12px;border:1px solid #26293d;">
      <h2 style="margin:0 0 12px;color:#a78bfa;">Verify your EventVerse account</h2>
      <p style="margin:0 0 16px;color:#c7cce0;line-height:1.5;">Hi ${safeName}, enter the 6-digit code below to verify your email address and finish creating your account:</p>
      <div style="background:#181b2b;border:1px solid rgba(139,92,246,0.4);border-radius:10px;padding:16px;text-align:center;font-size:28px;font-weight:800;letter-spacing:8px;color:#ffffff;margin-bottom:16px;">
        ${otp}
      </div>
      <p style="margin:0;color:#8e94b2;font-size:13px;">This code expires in ${expiresMinutes} minutes. Never share it with anyone.</p>
    </div>
  `.trim();

  return { subject, text, html };
}

async function sendViaBrevo({ to, name, subject, text, html }) {
  const fromEmail = process.env.EMAIL_FROM;
  if (!fromEmail) {
    const err = new Error('EMAIL_FROM must be set when using BREVO_API_KEY.');
    err.statusCode = 503;
    throw err;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': process.env.BREVO_API_KEY,
      },
      body: JSON.stringify({
        sender: { name: process.env.EMAIL_FROM_NAME || 'EventVerse', email: fromEmail },
        to: [{ email: to, name: name || to }],
        subject,
        textContent: text,
        htmlContent: html,
      }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const detail = await resp.text().catch(() => '');
      const err = new Error(`Brevo delivery failed (HTTP ${resp.status}): ${detail.slice(0, 200)}`);
      err.statusCode = 502;
      throw err;
    }
  } finally {
    clearTimeout(timer);
  }
}

async function sendViaResend({ to, subject, text, html }) {
  const fromEmail = process.env.EMAIL_FROM || 'EventVerse <onboarding@resend.dev>';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [to],
        subject,
        text,
        html,
      }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const detail = await resp.text().catch(() => '');
      const err = new Error(`Resend delivery failed (HTTP ${resp.status}): ${detail.slice(0, 200)}`);
      err.statusCode = 502;
      throw err;
    }
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Send a verification OTP email through the configured provider.
 * Uses Brevo or Resend HTTPS APIs in production, console log in local dev,
 * and an isolated in-memory capture store during automated tests.
 */
export async function sendVerificationOtpEmail({ to, name, otp, expiresMinutes = 10 }) {
  const cleanEmail = String(to || '').trim().toLowerCase();
  const provider = resolveEmailProvider();
  const content = buildVerificationEmail({ name, otp, expiresMinutes });

  if (provider === 'memory') {
    capturedByEmail.set(cleanEmail, {
      to: cleanEmail,
      otp,
      subject: content.subject,
      sentAt: new Date(),
    });
    return { delivered: true, provider: 'memory' };
  }

  if (provider === 'console') {
    capturedByEmail.set(cleanEmail, {
      to: cleanEmail,
      otp,
      subject: content.subject,
      sentAt: new Date(),
    });
    console.log(`\n[DEV EMAIL OTP] ${cleanEmail} -> Verification Code: ${otp} (expires in ${expiresMinutes}m)\n`);
    return { delivered: true, provider: 'console' };
  }

  if (provider === 'brevo') {
    await sendViaBrevo({ to: cleanEmail, name, ...content });
    return { delivered: true, provider: 'brevo' };
  }

  if (provider === 'resend') {
    await sendViaResend({ to: cleanEmail, ...content });
    return { delivered: true, provider: 'resend' };
  }

  const err = new Error(
    'Email verification service is not configured. Set BREVO_API_KEY (+ EMAIL_FROM) or RESEND_API_KEY in server environment variables.'
  );
  err.statusCode = 503;
  throw err;
}
