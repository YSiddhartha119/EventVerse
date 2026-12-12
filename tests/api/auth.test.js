import jwt from 'jsonwebtoken';
import request from 'supertest';
import { app, EmailVerification } from '../../server/index.js';
import { isValidEmailSyntax, verifyEmailDomain } from '../../server/utils/emailValidation.js';
import { getCapturedOtp } from '../../server/utils/emailService.js';
import { connectTestDb, resetTestDb, disconnectTestDb, registerUser } from './helpers/testEnv.js';

beforeAll(async () => {
  await connectTestDb();
}, 180000);

beforeEach(async () => {
  await resetTestDb();
});

afterAll(async () => {
  await disconnectTestDb();
});

describe('Health & Auth API (/api/health, /api/auth/*, /api/me)', () => {
  test('GET /api/health returns 200 and connected db status', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, db: 'connected' });
  });

  describe('POST /api/auth/signup/* — OTP pipeline, email validation & security checks', () => {
    test('completes 2-step OTP signup, hashes OTP/password, blocks unverified /register bypass, and verifies user', async () => {
      const reqRes = await request(app)
        .post('/api/auth/signup/request-otp')
        .send({
          name: 'Aarav Sharma',
          email: '  Aarav.Sharma@Gmail.com  ',
          password: 'Password123!',
          globalRole: 'organizer',
        });

      expect(reqRes.status).toBe(202);
      expect(reqRes.body.pendingVerification).toBe(true);
      expect(reqRes.body.email).toBe('aarav.sharma@gmail.com');
      expect(reqRes.body.otp).toBeUndefined();

      const otp = getCapturedOtp('aarav.sharma@gmail.com');
      expect(otp).toMatch(/^\d{6}$/);

      // Ensure OTP and password are stored hashed, never in plaintext
      const pendingDoc = await EmailVerification.findOne({ email: 'aarav.sharma@gmail.com' });
      expect(pendingDoc).toBeTruthy();
      expect(pendingDoc.otpHash).not.toBe(otp);
      expect(pendingDoc.passwordHash).not.toBe('Password123!');

      // /api/auth/register must also require OTP verification (no direct token bypass)
      const directBypass = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Bypass Attempt',
          email: 'meera@outlook.com',
          password: 'Password123!',
          globalRole: 'team_lead',
        });
      expect(directBypass.status).toBe(202);
      expect(directBypass.body.token).toBeUndefined();

      const verifyRes = await request(app)
        .post('/api/auth/signup/verify-otp')
        .send({ email: 'aarav.sharma@gmail.com', otp });

      expect(verifyRes.status).toBe(201);
      expect(typeof verifyRes.body.token).toBe('string');
      expect(verifyRes.body.user).toEqual({
        id: expect.any(String),
        name: 'Aarav Sharma',
        email: 'aarav.sharma@gmail.com',
        globalRole: 'organizer',
        emailVerified: true,
      });
      expect(verifyRes.body.user.password).toBeUndefined();

      // Reusing consumed OTP must fail cleanly
      const replayRes = await request(app)
        .post('/api/auth/signup/verify-otp')
        .send({ email: 'aarav.sharma@gmail.com', otp });
      expect(replayRes.status).toBe(400);
    });

    test('enforces brute-force lockout (5 wrong attempts), 10m TTL expiry (410), and 60s resend cooldown (429)', async () => {
      await request(app).post('/api/auth/signup/request-otp').send({
        name: 'Locked OTP User',
        email: 'locktest@gmail.com',
        password: 'Password123!',
        globalRole: 'volunteer',
      });
      const realOtp = getCapturedOtp('locktest@gmail.com');
      const wrongOtp = realOtp === '000000' ? '999999' : '000000';

      // Immediate resend hits 60s cooldown
      const cooldownRes = await request(app)
        .post('/api/auth/signup/resend-otp')
        .send({ email: 'locktest@gmail.com' });
      expect(cooldownRes.status).toBe(429);
      expect(cooldownRes.headers['retry-after']).toBeTruthy();

      // 4 bad attempts decrement remaining count; 5th deletes challenge with 429
      for (let i = 1; i <= 4; i += 1) {
        const res = await request(app)
          .post('/api/auth/signup/verify-otp')
          .send({ email: 'locktest@gmail.com', otp: wrongOtp });
        expect(res.status).toBe(400);
        expect(res.body.error).toMatch(/remaining/i);
      }
      const fifthFail = await request(app)
        .post('/api/auth/signup/verify-otp')
        .send({ email: 'locktest@gmail.com', otp: wrongOtp });
      expect(fifthFail.status).toBe(429);

      // Real OTP is invalidated after lockout
      const afterLockout = await request(app)
        .post('/api/auth/signup/verify-otp')
        .send({ email: 'locktest@gmail.com', otp: realOtp });
      expect(afterLockout.status).toBe(400);

      // Test resend & expiry lifecycle
      await request(app).post('/api/auth/signup/request-otp').send({
        name: 'Resend User',
        email: 'resend@gmail.com',
        password: 'Password123!',
        globalRole: 'team_lead',
      });
      const firstCode = getCapturedOtp('resend@gmail.com');

      await EmailVerification.updateOne(
        { email: 'resend@gmail.com' },
        { $set: { lastSentAt: new Date(Date.now() - 65000) } }
      );
      const resendOk = await request(app)
        .post('/api/auth/signup/resend-otp')
        .send({ email: 'resend@gmail.com' });
      expect(resendOk.status).toBe(202);
      const secondCode = getCapturedOtp('resend@gmail.com');
      expect(secondCode).toMatch(/^\d{6}$/);

      // Expire challenge
      await EmailVerification.updateOne(
        { email: 'resend@gmail.com' },
        { $set: { expiresAt: new Date(Date.now() - 5000) } }
      );
      const expiredRes = await request(app)
        .post('/api/auth/signup/verify-otp')
        .send({ email: 'resend@gmail.com', otp: secondCode });
      expect(expiredRes.status).toBe(410);
      expect(firstCode).toMatch(/^\d{6}$/);
    });

    test.each([
      ['missing @', 'not-an-email'],
      ['single-label host', 'user@localhost'],
      ['consecutive dots', 'user..dots@gmail.com'],
      ['leading dot', '.leading@gmail.com'],
      ['hyphen edge domain', 'user@-bad.com'],
      ['numeric TLD', 'user@domain.123'],
      ['empty local part', '@gmail.com'],
    ])('rejects malformed email syntax (%s) with 400', async (_label, email) => {
      expect(isValidEmailSyntax(email)).toBe(false);
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Invalid Email User',
          email,
          password: 'Password123!',
          globalRole: 'volunteer',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/valid email/i);
    });

    test('blocks disposable/typo domains on register and verifies DNS MX + DoH fallback logic', async () => {
      const typoRes = await request(app).post('/api/auth/register').send({
        name: 'Typo Domain User',
        email: 'student@gmial.com',
        password: 'Password123!',
        globalRole: 'volunteer',
      });
      expect(typoRes.status).toBe(400);
      expect(typoRes.body.error).toMatch(/gmail\.com/i);

      const disposableRes = await request(app).post('/api/auth/register').send({
        name: 'Disposable User',
        email: 'throwaway@mailinator.com',
        password: 'Password123!',
        globalRole: 'volunteer',
      });
      expect(disposableRes.status).toBe(400);

      const validMx = await verifyEmailDomain('gmail.com', {
        resolver: { resolveMx: async () => [{ exchange: 'gmail-smtp-in.l.google.com', priority: 5 }] },
      });
      expect(validMx.valid).toBe(true);

      const nullMx = await verifyEmailDomain('nullmx.org', {
        resolver: { resolveMx: async () => [{ exchange: '.', priority: 0 }] },
      });
      expect(nullMx.valid).toBe(false);

      const noMxData = await verifyEmailDomain('webonly.org', {
        resolver: {
          resolveMx: async () => {
            const err = new Error('no mx');
            err.code = 'ENODATA';
            throw err;
          },
        },
      });
      expect(noMxData.valid).toBe(false);

      const missingDomain = await verifyEmailDomain('doesnotexist.com', {
        resolver: {
          resolveMx: async () => {
            const err = new Error('not found');
            err.code = 'ENOTFOUND';
            throw err;
          },
        },
      });
      expect(missingDomain.valid).toBe(false);

      const dohFallbackReject = await verifyEmailDomain('typo-unknown-xyz.com', {
        resolver: {
          resolveMx: async () => {
            const err = new Error('timeout');
            err.code = 'ETIMEOUT';
            throw err;
          },
        },
        fetchFn: async () => ({ ok: true, json: async () => ({ Status: 3 }) }),
      });
      expect(dohFallbackReject.valid).toBe(false);

      const offlineFallback = await verifyEmailDomain('gmail.com', {
        resolver: {
          resolveMx: async () => {
            const err = new Error('timeout');
            err.code = 'ETIMEOUT';
            throw err;
          },
        },
        fetchFn: null,
      });
      expect(offlineFallback.valid).toBe(true);
      expect(offlineFallback.skipped).toBe(true);
    });

    test('rejects missing name, malformed email, short password (<8 chars), and invalid role with 400', async () => {
      const missingName = await request(app).post('/api/auth/register').send({
        name: '   ',
        email: 'valid@iiita.ac.in',
        password: 'Password123!',
        globalRole: 'volunteer',
      });
      expect(missingName.status).toBe(400);

      const badEmail = await request(app).post('/api/auth/register').send({
        name: 'Test User',
        email: 'not-an-email',
        password: 'Password123!',
        globalRole: 'volunteer',
      });
      expect(badEmail.status).toBe(400);

      const shortPass = await request(app).post('/api/auth/register').send({
        name: 'Test User',
        email: 'shortpass@iiita.ac.in',
        password: '1234567',
        globalRole: 'volunteer',
      });
      expect(shortPass.status).toBe(400);

      const badRole = await request(app).post('/api/auth/register').send({
        name: 'Test User',
        email: 'badrole@iiita.ac.in',
        password: 'Password123!',
        globalRole: 'superadmin',
      });
      expect(badRole.status).toBe(400);
    });

    test('rejects duplicate email registration with 409', async () => {
      await registerUser({
        name: 'First User',
        email: 'dup@iiita.ac.in',
        globalRole: 'volunteer',
      });

      const dup = await registerUser({
        name: 'Second User',
        email: 'DUP@iiita.ac.in',
        globalRole: 'team_lead',
      });

      expect(dup.res.status).toBe(409);
      expect(dup.res.body.error).toMatch(/already registered/i);
    });
  });

  describe('POST /api/auth/login & GET /api/me — JWT lifecycle & tampering', () => {
    test('logs in case-insensitively and authenticates GET /api/me', async () => {
      await registerUser({
        name: 'Priya Verma',
        email: 'priya@iiita.ac.in',
        password: 'StrongPass99',
        globalRole: 'team_lead',
      });

      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ email: 'PRIYA@IIITA.AC.IN', password: 'StrongPass99' });

      expect(loginRes.status).toBe(200);
      expect(loginRes.body.token).toBeTruthy();

      const meRes = await request(app)
        .get('/api/me')
        .set('Authorization', `Bearer ${loginRes.body.token}`);

      expect(meRes.status).toBe(200);
      expect(meRes.body).toEqual({
        id: loginRes.body.user.id,
        name: 'Priya Verma',
        email: 'priya@iiita.ac.in',
        globalRole: 'team_lead',
        emailVerified: true,
      });
    });

    test('rejects wrong password or unknown user with 401', async () => {
      await registerUser({
        name: 'Priya Verma',
        email: 'priya@iiita.ac.in',
        password: 'StrongPass99',
        globalRole: 'team_lead',
      });

      const wrongPass = await request(app)
        .post('/api/auth/login')
        .send({ email: 'priya@iiita.ac.in', password: 'WrongPassword' });
      expect(wrongPass.status).toBe(401);

      const unknownUser = await request(app)
        .post('/api/auth/login')
        .send({ email: 'ghost@iiita.ac.in', password: 'StrongPass99' });
      expect(unknownUser.status).toBe(401);
    });

    test('enforces selected globalRole on login when provided while keeping omitted role compatible', async () => {
      await registerUser({
        name: 'Rohan Kulkarni',
        email: 'rohan.role@iiita.ac.in',
        password: 'StrongPass99',
        globalRole: 'team_lead',
      });

      const invalidRoleRes = await request(app)
        .post('/api/auth/login')
        .send({ email: 'rohan.role@iiita.ac.in', password: 'StrongPass99', globalRole: 'admin' });
      expect(invalidRoleRes.status).toBe(400);

      const mismatchRes = await request(app)
        .post('/api/auth/login')
        .send({ email: 'rohan.role@iiita.ac.in', password: 'StrongPass99', globalRole: 'volunteer' });
      expect(mismatchRes.status).toBe(403);
      expect(mismatchRes.body.error).toMatch(/registered as/i);

      const matchingRes = await request(app)
        .post('/api/auth/login')
        .send({ email: 'rohan.role@iiita.ac.in', password: 'StrongPass99', globalRole: 'team_lead' });
      expect(matchingRes.status).toBe(200);
      expect(matchingRes.body.token).toBeTruthy();
      expect(matchingRes.body.user.globalRole).toBe('team_lead');
    });

    test('rejects missing, malformed, and forged JWT tokens on GET /api/me with 401', async () => {
      const noHeader = await request(app).get('/api/me');
      expect(noHeader.status).toBe(401);

      const badToken = await request(app)
        .get('/api/me')
        .set('Authorization', 'Bearer not.a.valid.jwt');
      expect(badToken.status).toBe(401);

      const forgedToken = jwt.sign({ sub: '507f1f77bcf86cd799439011' }, 'wrong-signing-secret', {
        expiresIn: '1h',
      });
      const forgedRes = await request(app)
        .get('/api/me')
        .set('Authorization', `Bearer ${forgedToken}`);
      expect(forgedRes.status).toBe(401);
    });
  });
});
