const E2E_OTP_KEY = process.env.E2E_OTP_INSPECT_KEY || 'pw-e2e-otp-key';

export async function fetchCapturedOtp(request, email) {
  const res = await request.get(`/api/auth/_e2e-otp?email=${encodeURIComponent(email)}`, {
    headers: { 'x-e2e-otp-key': E2E_OTP_KEY },
  });
  if (!res.ok()) {
    throw new Error(`Failed to fetch E2E OTP for ${email} (status ${res.status()})`);
  }
  const body = await res.json();
  return body.otp;
}

export async function registerVerifiedUser(request, { name, email, password, globalRole }) {
  const reqRes = await request.post('/api/auth/signup/request-otp', {
    data: { name, email, password, globalRole },
  });
  if (reqRes.status() !== 202) {
    throw new Error(`request-otp failed for ${email}: ${reqRes.status()} ${await reqRes.text()}`);
  }

  const otp = await fetchCapturedOtp(request, email);
  const verifyRes = await request.post('/api/auth/signup/verify-otp', {
    data: { email, otp },
  });
  if (verifyRes.status() !== 201) {
    throw new Error(`verify-otp failed for ${email}: ${verifyRes.status()} ${await verifyRes.text()}`);
  }

  return verifyRes.json();
}
