import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  app,
  User,
  EmailVerification,
  Event,
  SubEvent,
  Message,
  Announcement,
  AgentActionPlan,
  myCache,
} from '../../../server/index.js';
import { clearCapturedEmails, getCapturedOtp } from '../../../server/utils/emailService.js';

let mongod = null;

/**
 * Connect Mongoose to an isolated test database.
 * Uses TEST_MONGO_URI if provided (e.g. GitHub Actions MongoDB service container or local mongod),
 * otherwise spins up an ephemeral MongoMemoryServer instance without touching .env Atlas MONGO_URI.
 */
export async function connectTestDb() {
  if (mongoose.connection.readyState === 1) return;

  const uri = process.env.TEST_MONGO_URI;
  if (uri) {
    await mongoose.connect(uri);
    return;
  }

  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
}

/**
 * Clear all collections, email captures, and NodeCache between test cases.
 */
export async function resetTestDb() {
  myCache.flushAll();
  clearCapturedEmails();
  await Promise.all([
    User.deleteMany({}),
    EmailVerification.deleteMany({}),
    Event.deleteMany({}),
    SubEvent.deleteMany({}),
    Message.deleteMany({}),
    Announcement.deleteMany({}),
    AgentActionPlan.deleteMany({}),
  ]);
}

/**
 * Tear down Mongoose and stop MongoMemoryServer if started.
 */
export async function disconnectTestDb() {
  myCache.flushAll();
  clearCapturedEmails();
  await mongoose.disconnect();
  if (mongod) {
    await mongod.stop();
    mongod = null;
  }
}

/**
 * Register and OTP-verify a user via the full 2-step signup endpoints.
 */
export async function registerUser({ name, email, password = 'Password123!', globalRole }) {
  const reqRes = await request(app)
    .post('/api/auth/signup/request-otp')
    .send({ name, email, password, globalRole });

  if (reqRes.status !== 202) {
    return { res: reqRes, token: undefined, user: undefined };
  }

  const otp = getCapturedOtp(email);
  const verifyRes = await request(app)
    .post('/api/auth/signup/verify-otp')
    .send({ email, otp });

  return { res: verifyRes, token: verifyRes.body?.token, user: verifyRes.body?.user };
}
