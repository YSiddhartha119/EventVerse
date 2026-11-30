import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { app, User, Event, SubEvent, Message, Announcement, myCache } from '../../../server/index.js';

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
 * Clear all collections and flush NodeCache between test cases.
 */
export async function resetTestDb() {
  myCache.flushAll();
  await Promise.all([
    User.deleteMany({}),
    Event.deleteMany({}),
    SubEvent.deleteMany({}),
    Message.deleteMany({}),
    Announcement.deleteMany({}),
  ]);
}

/**
 * Tear down Mongoose and stop MongoMemoryServer if started.
 */
export async function disconnectTestDb() {
  myCache.flushAll();
  await mongoose.disconnect();
  if (mongod) {
    await mongod.stop();
    mongod = null;
  }
}

/**
 * Helper to register a user via the API and return { token, user, res }.
 */
export async function registerUser({ name, email, password = 'Password123!', globalRole }) {
  const res = await request(app)
    .post('/api/auth/register')
    .send({ name, email, password, globalRole });
  return { res, token: res.body?.token, user: res.body?.user };
}
