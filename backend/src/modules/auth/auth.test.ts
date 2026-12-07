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
  let adminCookie = '';
  let cashierCookie = '';

  beforeAll(async () => {
    await runMigrations(pool);
    await seedDatabase(pool);
    baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });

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

  it('enforces two-role RBAC: CASHIER gets 403 on /api/v1/admin/* and ADMIN cannot self-deactivate (409)', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/v1/auth/me`);
    expect(unauthRes.status).toBe(401);

    const cashierAdminRes = await fetch(`${baseUrl}/api/v1/admin/staff`, {
      headers: { cookie: cashierCookie },
    });
    expect(cashierAdminRes.status).toBe(403);
    const errBody = (await cashierAdminRes.json()) as { error: { code: string } };
    expect(errBody.error.code).toBe('FORBIDDEN');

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
});
