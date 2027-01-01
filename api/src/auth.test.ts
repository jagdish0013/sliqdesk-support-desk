import express from 'express';
import type { Express, Request, Response } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashSessionToken } from './auth/utils.js';
import type { AppConfig } from './config.js';
import { DEFAULT_SESSION_COOKIE_NAME } from './config.js';
import { errorHandler } from './errors.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { createRequireAuth, requireRole } from './middleware/auth.js';
import { resetTestDatabase, setupTestDatabase } from './test/db.js';

const testConfig: AppConfig = {
  port: 3000,
  nodeEnv: 'test',
  allowedOrigins: new Set(['http://localhost:5173']),
  cookieSecure: false,
  sessionTtlMs: 60 * 60 * 1000,
  sessionCookieName: DEFAULT_SESSION_COOKIE_NAME,
  bcryptRounds: 4,
  slaMinutes: 2,
  slaCheckSeconds: 10,
};

function extractSessionCookie(setCookieHeader: string[] | string | undefined): string {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const match = cookies.find((c) => c.startsWith(`${DEFAULT_SESSION_COOKIE_NAME}=`));
  if (!match) {
    throw new Error('Expected session cookie to be set');
  }
  return match;
}

function cookiePair(setCookie: string): string {
  return setCookie.split(';', 1)[0] ?? '';
}

function rawTokenFromCookie(setCookie: string): string {
  const pair = cookiePair(setCookie);
  return decodeURIComponent(pair.slice(`${DEFAULT_SESSION_COOKIE_NAME}=`.length));
}

describe('Auth & Tenant Context API', () => {
  let prisma: PrismaClient;
  let app: Express;

  beforeAll(async () => {
    prisma = await setupTestDatabase();
    app = createApp({ prisma, config: testConfig });
  });

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('signs up a new organization + ADMIN user, hashes password & token, and sets cookie', async () => {
    const res = await request(app)
      .post('/auth/signup')
      .set('Origin', 'http://localhost:5173')
      .send({
        organizationName: 'Acme Test',
        name: 'Alice Admin',
        email: '  ALICE@AcmeTest.Demo  ',
        password: 'StrongPassword123!',
        role: 'VIEWER', // must be ignored
        organizationId: '00000000-0000-4000-8000-000000000000', // must be ignored
      });

    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      name: 'Alice Admin',
      email: 'alice@acmetest.demo',
      role: 'ADMIN',
    });
    expect(res.body.organization.name).toBe('Acme Test');
    expect(res.body.organization.id).not.toBe('00000000-0000-4000-8000-000000000000');
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.token).toBeUndefined();

    const setCookie = extractSessionCookie(res.headers['set-cookie']);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Expires=/i);
    expect(setCookie).not.toMatch(/;\s*Secure/i);

    const rawToken = rawTokenFromCookie(setCookie);
    const storedSession = await prisma.session.findUnique({
      where: { tokenHash: hashSessionToken(rawToken) },
    });
    expect(storedSession).not.toBeNull();
    expect(storedSession?.tokenHash).not.toBe(rawToken);

    const storedUser = await prisma.user.findUnique({ where: { email: 'alice@acmetest.demo' } });
    expect(storedUser?.passwordHash.startsWith('$2b$')).toBe(true);

    const meRes = await request(app).get('/auth/me').set('Cookie', cookiePair(setCookie));
    expect(meRes.status).toBe(200);
    expect(meRes.body).toEqual(res.body);
  });

  it('rejects duplicate email with 409 (case-insensitive)', async () => {
    const first = await request(app).post('/auth/signup').send({
      organizationName: 'Org One',
      name: 'First',
      email: 'dup@example.com',
      password: 'Password123!',
    });
    expect(first.status).toBe(201);

    const second = await request(app).post('/auth/signup').send({
      organizationName: 'Org Two',
      name: 'Second',
      email: 'DUP@EXAMPLE.COM',
      password: 'Password123!',
    });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('rejects weak passwords (<8 chars) and passwords over 72 UTF-8 bytes', async () => {
    const shortRes = await request(app).post('/auth/signup').send({
      organizationName: 'Org',
      name: 'Short',
      email: 'short@example.com',
      password: '1234567',
    });
    expect(shortRes.status).toBe(400);
    expect(shortRes.body.error.code).toBe('VALIDATION_ERROR');

    // 37 two-byte characters = 74 UTF-8 bytes, even though JS length is only 37.
    const multibyteTooLong = 'é'.repeat(37);
    const longRes = await request(app).post('/auth/signup').send({
      organizationName: 'Org',
      name: 'Long',
      email: 'long@example.com',
      password: multibyteTooLong,
    });
    expect(longRes.status).toBe(400);
    expect(longRes.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('logs in with valid credentials and returns the same error for wrong email or wrong password', async () => {
    await request(app).post('/auth/signup').send({
      organizationName: 'Login Org',
      name: 'Bob',
      email: 'bob@example.com',
      password: 'ValidPassword123!',
    });

    const okRes = await request(app).post('/auth/login').send({
      email: ' BOB@example.com ',
      password: 'ValidPassword123!',
    });
    expect(okRes.status).toBe(200);
    expect(okRes.body.user.email).toBe('bob@example.com');
    expect(okRes.body.user.passwordHash).toBeUndefined();
    expect(extractSessionCookie(okRes.headers['set-cookie'])).toBeTruthy();

    const wrongPassRes = await request(app).post('/auth/login').send({
      email: 'bob@example.com',
      password: 'WrongPassword123!',
    });
    const wrongEmailRes = await request(app).post('/auth/login').send({
      email: 'nobody@example.com',
      password: 'WrongPassword123!',
    });

    expect(wrongPassRes.status).toBe(401);
    expect(wrongEmailRes.status).toBe(401);
    expect(wrongPassRes.body).toEqual(wrongEmailRes.body);
  });

  it('deletes session and clears cookie on logout; old cookie returns 401', async () => {
    const signupRes = await request(app).post('/auth/signup').send({
      organizationName: 'Logout Org',
      name: 'Cara',
      email: 'cara@example.com',
      password: 'ValidPassword123!',
    });
    const cookie = cookiePair(extractSessionCookie(signupRes.headers['set-cookie']));

    const logoutRes = await request(app).post('/auth/logout').set('Cookie', cookie);
    expect(logoutRes.status).toBe(204);
    expect(extractSessionCookie(logoutRes.headers['set-cookie'])).toMatch(/Max-Age=0|Expires=/i);

    const meAfterLogout = await request(app).get('/auth/me').set('Cookie', cookie);
    expect(meAfterLogout.status).toBe(401);
    expect(meAfterLogout.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects expired sessions with 401', async () => {
    const signupRes = await request(app).post('/auth/signup').send({
      organizationName: 'Expiry Org',
      name: 'Dan',
      email: 'dan@example.com',
      password: 'ValidPassword123!',
    });
    const setCookie = extractSessionCookie(signupRes.headers['set-cookie']);
    const tokenHash = hashSessionToken(rawTokenFromCookie(setCookie));

    await prisma.session.update({
      where: { tokenHash },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const meRes = await request(app).get('/auth/me').set('Cookie', cookiePair(setCookie));
    expect(meRes.status).toBe(401);
    expect(meRes.body.error.code).toBe('SESSION_EXPIRED');

    const remaining = await prisma.session.findUnique({ where: { tokenHash } });
    expect(remaining).toBeNull();
  });

  it('rejects removed users on both /auth/me and /auth/login with 401', async () => {
    const signupRes = await request(app).post('/auth/signup').send({
      organizationName: 'Removal Org',
      name: 'Eve',
      email: 'eve@example.com',
      password: 'ValidPassword123!',
    });
    const cookie = cookiePair(extractSessionCookie(signupRes.headers['set-cookie']));

    await prisma.user.update({
      where: { id: signupRes.body.user.id },
      data: { removedAt: new Date() },
    });

    const meRes = await request(app).get('/auth/me').set('Cookie', cookie);
    expect(meRes.status).toBe(401);

    const loginRes = await request(app).post('/auth/login').send({
      email: 'eve@example.com',
      password: 'ValidPassword123!',
    });
    expect(loginRes.status).toBe(401);
    expect(loginRes.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('enforces requireRole on the server (403 for wrong role, 200 for allowed role)', async () => {
    const signupRes = await request(app).post('/auth/signup').send({
      organizationName: 'Role Org',
      name: 'Frank',
      email: 'frank@example.com',
      password: 'ValidPassword123!',
    });
    const cookie = cookiePair(extractSessionCookie(signupRes.headers['set-cookie']));

    // Downgrade Frank to VIEWER directly in DB to verify middleware checks DB role.
    await prisma.user.update({
      where: { id: signupRes.body.user.id },
      data: { role: 'VIEWER' },
    });

    // Test requireAuth + requireRole on a dedicated Express app so app.ts has no test routes.
    const roleApp = express();
    const requireAuth = createRequireAuth(prisma, testConfig);
    roleApp.get('/admin-only', requireAuth, requireRole('ADMIN'), (req: Request, res: Response) => {
      res.status(200).json({ auth: req.auth });
    });
    roleApp.use(errorHandler);

    const forbiddenRes = await request(roleApp)
      .get('/admin-only')
      .set('Cookie', cookie)
      .set('x-role', 'ADMIN'); // must be ignored
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body.error.code).toBe('FORBIDDEN');

    await prisma.user.update({
      where: { id: signupRes.body.user.id },
      data: { role: 'ADMIN' },
    });

    const allowedRes = await request(roleApp).get('/admin-only').set('Cookie', cookie);
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.body.auth).toMatchObject({
      userId: signupRes.body.user.id,
      organizationId: signupRes.body.organization.id,
      role: 'ADMIN',
    });
  });

  it('rejects state-changing requests from unknown Origin', async () => {
    const res = await request(app).post('/auth/login').set('Origin', 'https://evil.example').send({
      email: 'x@example.com',
      password: 'ValidPassword123!',
    });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('INVALID_ORIGIN');

    const crossSiteRes = await request(app)
      .post('/auth/login')
      .set('Sec-Fetch-Site', 'cross-site')
      .send({
        email: 'x@example.com',
        password: 'ValidPassword123!',
      });
    expect(crossSiteRes.status).toBe(403);
    expect(crossSiteRes.body.error.code).toBe('INVALID_ORIGIN');
  });
});
