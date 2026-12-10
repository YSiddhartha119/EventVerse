import jwt from 'jsonwebtoken';
import request from 'supertest';
import { app } from '../../server/index.js';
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

  describe('POST /api/auth/register — domain restrictions, schema & boundary checks', () => {
    test('registers a valid @iiita.ac.in organizer and omits password hash from response', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Aarav Sharma',
          email: 'Aarav.Sharma@iiita.ac.in',
          password: 'Password123!',
          globalRole: 'organizer',
        });

      expect(res.status).toBe(201);
      expect(typeof res.body.token).toBe('string');
      expect(res.body.user).toEqual({
        id: expect.any(String),
        name: 'Aarav Sharma',
        email: 'aarav.sharma@iiita.ac.in',
        globalRole: 'organizer',
      });
      expect(res.body.user.password).toBeUndefined();
    });

    test.each([
      ['gmail.com', 'student@gmail.com'],
      ['yahoo.com', 'external@yahoo.com'],
      ['subdomain spoof', 'attacker@evil-iiita.ac.in'],
      ['extra subdomain', 'user@sub.iiita.ac.in'],
    ])('rejects non-@iiita.ac.in domain (%s) with 403', async (_label, email) => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Outside User',
          email,
          password: 'Password123!',
          globalRole: 'volunteer',
        });

      expect(res.status).toBe(403);
      expect(res.body.error).toMatch(/@iiita\.ac\.in/i);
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
