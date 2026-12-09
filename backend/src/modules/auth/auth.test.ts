import assert from 'node:assert/strict';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import { createPgPool } from '../../infra/db.js';
import { runMigrations } from '../../infra/migrate.js';
import { createRedisClients } from '../../infra/redis.js';
import { seedDatabase } from '../../infra/seed.js';
import { validateImageMagicBytes } from '../../infra/minio.js';
import { createSmtpMailer, type Mailer } from '../../infra/mailer.js';

interface SentOtpMail {
  to: string;
  username: string;
  otp: string;
}

function extractSetCookieHeader(res: Response): string {
  const raw = res.headers.get('set-cookie');
  assert.ok(raw, 'Expected Set-Cookie header');
  const cookiePair = raw.split(';')[0];
  assert.ok(cookiePair, 'Expected cookie key=value');
  return cookiePair;
}

describe('Auth, Two-Role RBAC & Real Email-OTP Staff Onboarding (US-09)', () => {
  const pool = createPgPool();
  const redis = createRedisClients();
  const sentEmails: SentOtpMail[] = [];
  const createdUserIds: string[] = [];

  const mockMailer: Mailer = {
    async sendStaffOtpEmail(to: string, username: string, otp: string): Promise<void> {
      sentEmails.push({ to, username, otp });
    },
  };

  const app = buildApp({
    logger: false,
    pool,
    redis: redis.client,
    mailer: mockMailer,
  });

  let baseUrl = '';
  let devCookie = '';
  let adminCookie = '';
  let cashierCookie = '';

  beforeAll(async () => {
    await runMigrations(pool);
    await seedDatabase(pool);
    baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });

    const devLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'developer', password: 'StarsGluDev#2026' }),
    });
    expect(devLoginRes.status).toBe(200);
    devCookie = extractSetCookieHeader(devLoginRes);

    const adminLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'StarsGluAdmin#2026' }),
    });
    expect(adminLoginRes.status).toBe(200);
    adminCookie = extractSetCookieHeader(adminLoginRes);

    const cashierLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cashier', password: 'StarsGluCashier#2026' }),
    });
    expect(cashierLoginRes.status).toBe(200);
    cashierCookie = extractSetCookieHeader(cashierLoginRes);
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      for (const userId of createdUserIds) {
        const sids = await redis.client.smembers(`staff:user-sessions:${userId}`);
        if (sids.length > 0) {
          await redis.client.del(...sids.map((sid) => `staff:session:${sid}`));
        }
        await redis.client.del(
          `staff:user-sessions:${userId}`,
          `staff:otp:${userId}`,
          `staff:otp:attempts:${userId}`,
          `staff:otp:cooldown:${userId}`,
        );
      }
      await pool.query(`DELETE FROM staff_users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
    }
    await app.close();
    await redis.close();
    await pool.end();
  });

  it('validates image magic bytes strictly for JPG, PNG, WebP and rejects SVG/arbitrary bytes', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const webp = Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'binary');
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8');

    expect(validateImageMagicBytes(jpeg)).toEqual({ mime: 'image/jpeg', ext: 'jpg' });
    expect(validateImageMagicBytes(png)).toEqual({ mime: 'image/png', ext: 'png' });
    expect(validateImageMagicBytes(webp)).toEqual({ mime: 'image/webp', ext: 'webp' });
    expect(validateImageMagicBytes(svg)).toBeNull();
    expect(validateImageMagicBytes(Buffer.from('hello'))).toBeNull();
  });

  it('rejects weak password with 400 WEAK_PASSWORD and sends zero SMTP emails', async () => {
    const beforeCount = sentEmails.length;
    const res = await fetch(`${baseUrl}/api/v1/admin/staff`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({
        email: 'weak@starsglu.id',
        phone_number: '081234567801',
        username: 'weak_staff',
        role: 'CASHIER',
        password: 'password123',
        retype_password: 'password123',
      }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('WEAK_PASSWORD');
    expect(sentEmails.length).toBe(beforeCount);
  });

  it('rejects mismatched retype_password with 400 PASSWORD_MISMATCH', async () => {
    const beforeCount = sentEmails.length;
    const res = await fetch(`${baseUrl}/api/v1/admin/staff`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({
        email: 'mismatch@starsglu.id',
        phone_number: '081234567802',
        username: 'mismatch_staff',
        role: 'CASHIER',
        password: 'StarsGlu#2026',
        retype_password: 'Different#2026',
      }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('PASSWORD_MISMATCH');
    expect(sentEmails.length).toBe(beforeCount);
  });

  it('onboards staff as PENDING_EMAIL_VERIFICATION, stores hashed OTP in Redis, blocks unverified login, verifies OTP, and enforces resend cooldown', async () => {
    const suffix = Date.now().toString().slice(-6);
    const username = `otp_cashier_${suffix}`;
    const email = `${username}@starsglu.id`;

    const createRes = await fetch(`${baseUrl}/api/v1/admin/staff`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({
        email,
        phone_number: '081234567803',
        username,
        full_name: 'OTP Cashier',
        role: 'CASHIER',
        password: 'StarsGlu#2026',
        retype_password: 'StarsGlu#2026',
      }),
    });

    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; status: string; username: string };
    createdUserIds.push(created.id);
    expect(created.status).toBe('PENDING_EMAIL_VERIFICATION');

    const lastMail = sentEmails.find((m) => m.to === email);
    assert.ok(lastMail, 'Expected SMTP OTP email to be sent');
    expect(lastMail.otp).toMatch(/^\d{6}$/);

    // Verify Redis stores SHA-256 hash, never plaintext OTP
    const storedOtpHash = await redis.client.get(`staff:otp:${created.id}`);
    assert.ok(storedOtpHash, 'Expected hashed OTP in Redis');
    expect(storedOtpHash).not.toBe(lastMail.otp);
    expect(storedOtpHash).toMatch(/^[a-f0-9]{64}$/);

    // Login before OTP verification returns 403 EMAIL_NOT_VERIFIED
    const preVerifyLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password: 'StarsGlu#2026' }),
    });
    expect(preVerifyLogin.status).toBe(403);
    const preVerifyBody = (await preVerifyLogin.json()) as { error: { code: string } };
    expect(preVerifyBody.error.code).toBe('EMAIL_NOT_VERIFIED');

    // Immediate resend enforces 60s cooldown
    const resendRes = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/resend-otp`, {
      method: 'POST',
      headers: { cookie: adminCookie },
    });
    expect(resendRes.status).toBe(429);
    const resendBody = (await resendRes.json()) as { error: { code: string } };
    expect(resendBody.error.code).toBe('OTP_RESEND_COOLDOWN');

    // Wrong OTP increments attempts and locks after 5 attempts
    const wrongOtp = lastMail.otp === '000000' ? '999999' : '000000';
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const badRes = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/verify-otp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: adminCookie,
        },
        body: JSON.stringify({ otp_code: wrongOtp }),
      });
      expect(badRes.status).toBe(400);
      const attemptsStored = await redis.client.get(`staff:otp:attempts:${created.id}`);
      expect(Number(attemptsStored)).toBe(attempt);
    }

    // 6th attempt is locked out even if correct OTP is supplied
    const lockedRes = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/verify-otp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({ otp_code: lastMail.otp }),
    });
    expect(lockedRes.status).toBe(429);
    const lockedBody = (await lockedRes.json()) as { error: { code: string } };
    expect(lockedBody.error.code).toBe('OTP_MAX_ATTEMPTS');

    // Clear cooldown in Redis, resend, and verify with fresh OTP
    await redis.client.del(`staff:otp:cooldown:${created.id}`);
    const resendOk = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/resend-otp`, {
      method: 'POST',
      headers: { cookie: adminCookie },
    });
    expect(resendOk.status).toBe(200);
    const freshMail = [...sentEmails].reverse().find((m) => m.to === email);
    assert.ok(freshMail);

    const verifyOk = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/verify-otp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({ otp_code: freshMail.otp }),
    });
    expect(verifyOk.status).toBe(200);
    const activated = (await verifyOk.json()) as { status: string; email_verified_at: string | null };
    expect(activated.status).toBe('ACTIVE');
    expect(activated.email_verified_at).not.toBeNull();

    // Now login succeeds
    const postVerifyLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password: 'StarsGlu#2026' }),
    });
    expect(postVerifyLogin.status).toBe(200);
    const newStaffCookie = extractSetCookieHeader(postVerifyLogin);

    // Password reset enforces complexity/match, updates Argon2id hash, and revokes sessions
    const badReset = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/reset-password`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({ password: 'weak', retype_password: 'weak' }),
    });
    expect(badReset.status).toBe(400);

    const mismatchReset = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/reset-password`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({ password: 'NewValid#2026', retype_password: 'OtherValid#2026' }),
    });
    expect(mismatchReset.status).toBe(400);

    const okReset = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/reset-password`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({ password: 'NewValid#2026', retype_password: 'NewValid#2026' }),
    });
    expect(okReset.status).toBe(200);

    // Old session revoked immediately
    const meAfterReset = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { cookie: newStaffCookie },
    });
    expect(meAfterReset.status).toBe(401);

    // Login with new password succeeds
    const loginNewPwd = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password: 'NewValid#2026' }),
    });
    expect(loginNewPwd.status).toBe(200);
    const activeSessionCookie = extractSetCookieHeader(loginNewPwd);

    // Deactivation revokes all Redis sessions immediately -> next /auth/me returns 401
    const deactivateRes = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/status`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({ status: 'DEACTIVATED' }),
    });
    expect(deactivateRes.status).toBe(200);

    const meAfterDeactivate = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { cookie: activeSessionCookie },
    });
    expect(meAfterDeactivate.status).toBe(401);
  });

  it('enforces 3-tier RBAC (C1), protects DEVELOPER accounts from ADMIN, and blocks self-deactivation (409)', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/v1/auth/me`);
    expect(unauthRes.status).toBe(401);

    // CASHIER: 403 on /admin/*, 200 on /cashier/*
    const cashierAdminRes = await fetch(`${baseUrl}/api/v1/admin/staff`, {
      headers: { cookie: cashierCookie },
    });
    expect(cashierAdminRes.status).toBe(403);
    expect(((await cashierAdminRes.json()) as { error: { code: string } }).error.code).toBe(
      'FORBIDDEN',
    );

    const cashierOrdersRes = await fetch(`${baseUrl}/api/v1/cashier/orders`, {
      headers: { cookie: cashierCookie },
    });
    expect(cashierOrdersRes.status).toBe(200);

    // ADMIN: 200 on /admin/*, 403 on /cashier/*
    const adminCashierRes = await fetch(`${baseUrl}/api/v1/cashier/orders`, {
      headers: { cookie: adminCookie },
    });
    expect(adminCashierRes.status).toBe(403);
    expect(((await adminCashierRes.json()) as { error: { code: string } }).error.code).toBe(
      'FORBIDDEN',
    );

    // DEVELOPER: 200 on BOTH /admin/* and /cashier/*
    const devAdminRes = await fetch(`${baseUrl}/api/v1/admin/staff`, {
      headers: { cookie: devCookie },
    });
    expect(devAdminRes.status).toBe(200);
    const staffList = (await devAdminRes.json()) as Array<{ id: string; username: string; role: string }>;
    const devAccount = staffList.find((s) => s.role === 'DEVELOPER');
    assert.ok(devAccount, 'Expected seeded DEVELOPER account');

    const devCashierRes = await fetch(`${baseUrl}/api/v1/cashier/orders`, {
      headers: { cookie: devCookie },
    });
    expect(devCashierRes.status).toBe(200);

    // ADMIN cannot create, reset password, change role, or deactivate a DEVELOPER account (403 FORBIDDEN)
    const adminCreateDevRes = await fetch(`${baseUrl}/api/v1/admin/staff`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        email: 'rogue_dev@starsglu.id',
        phone_number: '081234567899',
        username: 'rogue_dev',
        role: 'DEVELOPER',
        password: 'StarsGlu#2026',
        retype_password: 'StarsGlu#2026',
      }),
    });
    expect(adminCreateDevRes.status).toBe(403);

    const adminResetDevRes = await fetch(
      `${baseUrl}/api/v1/admin/staff/${devAccount.id}/reset-password`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({ password: 'NewValid#2026', retype_password: 'NewValid#2026' }),
      },
    );
    expect(adminResetDevRes.status).toBe(403);

    const adminDeactivateDevRes = await fetch(
      `${baseUrl}/api/v1/admin/staff/${devAccount.id}/status`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({ status: 'DEACTIVATED' }),
      },
    );
    expect(adminDeactivateDevRes.status).toBe(403);

    const adminRoleDevRes = await fetch(`${baseUrl}/api/v1/admin/staff/${devAccount.id}/role`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ role: 'CASHIER' }),
    });
    expect(adminRoleDevRes.status).toBe(403);

    const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { cookie: adminCookie },
    });
    expect(meRes.status).toBe(200);
    const adminProfile = (await meRes.json()) as { id: string; role: string };
    expect(adminProfile.role).toBe('ADMIN');

    const selfDeactivateRes = await fetch(
      `${baseUrl}/api/v1/admin/staff/${adminProfile.id}/status`,
      {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: adminCookie,
        },
        body: JSON.stringify({ status: 'DEACTIVATED' }),
      },
    );
    expect(selfDeactivateRes.status).toBe(409);
    const selfBody = (await selfDeactivateRes.json()) as { error: { code: string } };
    expect(selfBody.error.code).toBe('CANNOT_SELF_DEACTIVATE');
  });

  it('enforces Redis sliding idle timeout (SESSION_IDLE_TIMEOUT) on authenticated requests (E1)', async () => {
    const prevIdleEnv = process.env.STAFF_IDLE_TIMEOUT_SECONDS;
    process.env.STAFF_IDLE_TIMEOUT_SECONDS = '2';

    try {
      const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'cashier', password: 'StarsGluCashier#2026' }),
      });
      expect(loginRes.status).toBe(200);
      const idleCookie = extractSetCookieHeader(loginRes);
      const sid = idleCookie.split('=')[1]!;

      const initialTtl = await redis.client.ttl(`staff:session:idle:${sid}`);
      expect(initialTtl).toBeGreaterThan(0);
      expect(initialTtl).toBeLessThanOrEqual(2);

      // Authenticated non-SSE request succeeds before timeout and refreshes TTL
      const okMe = await fetch(`${baseUrl}/api/v1/auth/me`, {
        headers: { cookie: idleCookie },
      });
      expect(okMe.status).toBe(200);

      // Wait past 2s idle TTL -> Redis idle key expires -> 401 SESSION_IDLE_TIMEOUT
      await new Promise((r) => setTimeout(r, 2_200));

      const timedOutMe = await fetch(`${baseUrl}/api/v1/auth/me`, {
        headers: { cookie: idleCookie },
      });
      expect(timedOutMe.status).toBe(401);
      const errBody = (await timedOutMe.json()) as { error: { code: string } };
      expect(errBody.error.code).toBe('SESSION_IDLE_TIMEOUT');
    } finally {
      if (prevIdleEnv === undefined) {
        delete process.env.STAFF_IDLE_TIMEOUT_SECONDS;
      } else {
        process.env.STAFF_IDLE_TIMEOUT_SECONDS = prevIdleEnv;
      }
    }
  });

  it('logs in by email, logs out to revoke Redis session, and dispatches real SMTP OTP to Mailpit', async () => {
    const emailLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cashier@starsglu.id', password: 'StarsGluCashier#2026' }),
    });
    expect(emailLoginRes.status).toBe(200);
    const sessionCookie = extractSetCookieHeader(emailLoginRes);

    const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { cookie: sessionCookie },
    });
    expect(logoutRes.status).toBe(200);

    const meAfterLogout = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { cookie: sessionCookie },
    });
    expect(meAfterLogout.status).toBe(401);

    const smtpMailer = createSmtpMailer();
    const probeEmail = `smtp_probe_${Date.now()}@starsglu.id`;
    await smtpMailer.sendStaffOtpEmail(probeEmail, 'smtp_probe', '654321');

    const mailpitRes = await fetch('http://127.0.0.1:8025/api/v1/messages');
    expect(mailpitRes.status).toBe(200);
    const mailpitData = (await mailpitRes.json()) as {
      messages: Array<{ To?: Array<{ Address?: string }>; Snippet?: string }>;
    };
    const delivered = mailpitData.messages.find((m) =>
      m.To?.some((recipient) => recipient.Address === probeEmail),
    );
    assert.ok(delivered, 'Expected Mailpit to receive OTP email');
    expect(delivered.Snippet).toContain('654321');
  });

  it('GET /api/v1/admin/staff/audit returns staff audit logs for ADMIN/DEVELOPER and 403 for CASHIER', async () => {
    const cashierAuditRes = await fetch(`${baseUrl}/api/v1/admin/staff/audit`, {
      headers: { cookie: cashierCookie },
    });
    expect(cashierAuditRes.status).toBe(403);

    const adminAuditRes = await fetch(`${baseUrl}/api/v1/admin/staff/audit`, {
      headers: { cookie: adminCookie },
    });
    expect(adminAuditRes.status).toBe(200);
    const logs = (await adminAuditRes.json()) as Array<{
      action: string;
      actor_username: string;
      summary: string;
    }>;
    expect(Array.isArray(logs)).toBe(true);
    expect(logs.some((entry) => entry.action === 'STAFF_CREATED_PENDING_OTP')).toBe(true);
    expect(logs.some((entry) => entry.action === 'STAFF_EMAIL_OTP_VERIFIED')).toBe(true);
  });

  it('enforces role-aware idle timeout defaults: 60 minutes (3600s) for CASHIER and 15 minutes (900s) for ADMIN/DEVELOPER (Item #27)', async () => {
    const prevIdleEnv = process.env.STAFF_IDLE_TIMEOUT_SECONDS;
    const prevCashierEnv = process.env.CASHIER_IDLE_TIMEOUT_SECONDS;
    const prevAdminEnv = process.env.ADMIN_IDLE_TIMEOUT_SECONDS;
    delete process.env.STAFF_IDLE_TIMEOUT_SECONDS;
    delete process.env.CASHIER_IDLE_TIMEOUT_SECONDS;
    delete process.env.ADMIN_IDLE_TIMEOUT_SECONDS;

    try {
      const cashierLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'cashier', password: 'StarsGluCashier#2026' }),
      });
      expect(cashierLogin.status).toBe(200);
      const cashierBody = (await cashierLogin.json()) as { idle_timeout_seconds?: number };
      expect(cashierBody.idle_timeout_seconds).toBe(3_600);
      const cashierSid = extractSetCookieHeader(cashierLogin).split('=')[1]!;
      const cashierTtl = await redis.client.ttl(`staff:session:idle:${cashierSid}`);
      expect(cashierTtl).toBeGreaterThan(3_500);
      expect(cashierTtl).toBeLessThanOrEqual(3_600);

      const adminLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'StarsGluAdmin#2026' }),
      });
      expect(adminLogin.status).toBe(200);
      const adminBody = (await adminLogin.json()) as { idle_timeout_seconds?: number };
      expect(adminBody.idle_timeout_seconds).toBe(900);
      const adminSid = extractSetCookieHeader(adminLogin).split('=')[1]!;
      const adminTtl = await redis.client.ttl(`staff:session:idle:${adminSid}`);
      expect(adminTtl).toBeGreaterThan(850);
      expect(adminTtl).toBeLessThanOrEqual(900);

      const devLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'developer', password: 'StarsGluDev#2026' }),
      });
      expect(devLogin.status).toBe(200);
      const devBody = (await devLogin.json()) as { idle_timeout_seconds?: number };
      expect(devBody.idle_timeout_seconds).toBe(900);
    } finally {
      if (prevIdleEnv !== undefined) process.env.STAFF_IDLE_TIMEOUT_SECONDS = prevIdleEnv;
      if (prevCashierEnv !== undefined) process.env.CASHIER_IDLE_TIMEOUT_SECONDS = prevCashierEnv;
      if (prevAdminEnv !== undefined) process.env.ADMIN_IDLE_TIMEOUT_SECONDS = prevAdminEnv;
    }
  });

  it('DELETE /api/v1/admin/staff/:id enforces guards and preserves audit snapshots (Item #4)', async () => {
    const devMeRes = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { cookie: devCookie } });
    const devMe = (await devMeRes.json()) as { id: string; username: string };

    // 1. Self-deletion blocked (400 CANNOT_DELETE_SELF)
    const selfDelRes = await fetch(`${baseUrl}/api/v1/admin/staff/${devMe.id}`, {
      method: 'DELETE',
      headers: { cookie: devCookie },
    });
    expect(selfDelRes.status).toBe(400);
    expect(((await selfDelRes.json()) as { error: { code: string } }).error.code).toBe(
      'CANNOT_DELETE_SELF',
    );

    // 2. ADMIN cannot delete DEVELOPER (403 FORBIDDEN)
    const adminDelDevRes = await fetch(`${baseUrl}/api/v1/admin/staff/${devMe.id}`, {
      method: 'DELETE',
      headers: { cookie: adminCookie },
    });
    expect(adminDelDevRes.status).toBe(403);

    // 3. Create temp CASHIER + verify OTP + insert order_audit_logs referencing them + delete -> preserves audit snapshot
    const suffix = Date.now().toString().slice(-6);
    const tempUsername = `del_staff_${suffix}`;
    const tempEmail = `${tempUsername}@starsglu.id`;

    const createRes = await fetch(`${baseUrl}/api/v1/admin/staff`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: devCookie },
      body: JSON.stringify({
        email: tempEmail,
        phone_number: '081234567888',
        username: tempUsername,
        role: 'CASHIER',
        password: 'StarsGlu#2026',
        retype_password: 'StarsGlu#2026',
      }),
    });
    expect(createRes.status).toBe(201);
    const tempUser = (await createRes.json()) as { id: string; username: string };
    createdUserIds.push(tempUser.id);

    const mail = [...sentEmails].reverse().find((m) => m.to === tempEmail);
    assert.ok(mail);
    const verifyRes = await fetch(`${baseUrl}/api/v1/admin/staff/${tempUser.id}/verify-otp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: devCookie },
      body: JSON.stringify({ otp_code: mail.otp }),
    });
    expect(verifyRes.status).toBe(200);

    const tempLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: tempUsername, password: 'StarsGlu#2026' }),
    });
    expect(tempLogin.status).toBe(200);
    const tempCookie = extractSetCookieHeader(tempLogin);

    // Attach an order_audit_logs row pointing at tempUser.id
    const seededOrderId = '88888888-8888-4888-8888-888888888801';
    const auditLogRes = await pool.query<{ id: string }>(
      `INSERT INTO order_audit_logs (order_id, actor_type, actor_user_id, actor_role, action)
       VALUES ($1, 'STAFF', $2, 'CASHIER', 'ORDER_STATUS_CHANGED')
       RETURNING id`,
      [seededOrderId, tempUser.id],
    );
    const insertedOrderAuditId = auditLogRes.rows[0]!.id;

    try {
      const delRes = await fetch(`${baseUrl}/api/v1/admin/staff/${tempUser.id}`, {
        method: 'DELETE',
        headers: { cookie: devCookie },
      });
      expect(delRes.status).toBe(200);
      expect(await delRes.json()).toEqual({
        deleted: true,
        id: tempUser.id,
        username: tempUsername,
      });

      // Redis session immediately revoked -> 401
      const meAfterDel = await fetch(`${baseUrl}/api/v1/auth/me`, {
        headers: { cookie: tempCookie },
      });
      expect(meAfterDel.status).toBe(401);

      // order_audit_logs row preserved with actor_user_id = NULL + preserved username snapshot
      const preservedAudit = await pool.query<{
        actor_user_id: string | null;
        actor_username_snapshot: string | null;
      }>(
        `SELECT actor_user_id, actor_username_snapshot FROM order_audit_logs WHERE id = $1`,
        [insertedOrderAuditId],
      );
      expect(preservedAudit.rows[0]?.actor_user_id).toBeNull();
      expect(preservedAudit.rows[0]?.actor_username_snapshot).toBe(tempUsername);

      // staff_audit_logs recorded STAFF_DELETED and preserved previous logs for tempUsername
      const staffAuditRes = await fetch(`${baseUrl}/api/v1/admin/staff/audit`, {
        headers: { cookie: devCookie },
      });
      const staffLogs = (await staffAuditRes.json()) as Array<{
        action: string;
        target_username: string;
      }>;
      expect(
        staffLogs.some((l) => l.action === 'STAFF_DELETED' && l.target_username === tempUsername),
      ).toBe(true);
      expect(
        staffLogs.some(
          (l) => l.action === 'STAFF_EMAIL_OTP_VERIFIED' && l.target_username === tempUsername,
        ),
      ).toBe(true);
    } finally {
      await pool.query(`DELETE FROM order_audit_logs WHERE id = $1`, [insertedOrderAuditId]);
      await pool.query(`DELETE FROM staff_audit_logs WHERE target_username = $1`, [tempUsername]);
    }
  });
});
