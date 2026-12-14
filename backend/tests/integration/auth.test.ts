import assert from 'node:assert/strict';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  generateTotpCode,
  type AdminTotpSetupResponse,
  type LoginChallengeResponse,
  type PaginatedStaffAuditResponse,
  type TotpSetupVerifyResponse,
} from '@starsglu/contracts';
import { buildApp } from '../../src/app.js';
import { createPgPool } from '../../src/infra/db.js';
import { runMigrations } from '../../src/infra/migrate.js';
import { createRedisClients } from '../../src/infra/redis.js';
import { seedDatabase } from '../../src/infra/seed.js';
import { validateImageMagicBytes } from '../../src/infra/minio.js';
import { createSmtpMailer, type Mailer } from '../../src/infra/mailer.js';
import { loginStaff } from '../../src/modules/auth/auth.service.js';
import { decryptTotpSecret } from '../../src/modules/auth/totp.service.js';
import { loginStaffWithTotp, TEST_TOTP_SECRETS } from './authTestHelper.js';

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

    const devAuth = await loginStaffWithTotp(
      baseUrl,
      'developer',
      'StarsGluDev#2026',
      TEST_TOTP_SECRETS.developer,
    );
    devCookie = devAuth.cookie;

    const adminAuth = await loginStaffWithTotp(
      baseUrl,
      'admin',
      'StarsGluAdmin#2026',
      TEST_TOTP_SECRETS.admin,
    );
    adminCookie = adminAuth.cookie;

    const cashierAuth = await loginStaffWithTotp(
      baseUrl,
      'cashier',
      'StarsGluCashier#2026',
      TEST_TOTP_SECRETS.cashier,
    );
    cashierCookie = cashierAuth.cookie;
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
          `auth:totp:failed:${userId}`,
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
        full_name: 'Weak Staff',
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
        full_name: 'Mismatch Staff',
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

    const missingFullNameRes = await fetch(`${baseUrl}/api/v1/admin/staff`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({
        email,
        phone_number: '081234567803',
        username,
        full_name: '   ',
        role: 'CASHIER',
        password: 'StarsGlu#2026',
        retype_password: 'StarsGlu#2026',
      }),
    });
    expect(missingFullNameRes.status).toBe(400);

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

    // Batch 2.5I Item #16: Freshly OTP-verified account has totp_enabled=false and logs in directly
    const postVerifyLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password: 'StarsGlu#2026' }),
    });
    expect(postVerifyLogin.status).toBe(200);
    const newStaffCookie = extractSetCookieHeader(postVerifyLogin);
    const directChallenge = (await postVerifyLogin.json()) as LoginChallengeResponse;
    assert.equal(directChallenge.status, 'AUTHENTICATED');
    expect(directChallenge.user.totp_enabled).toBe(false);
    expect(directChallenge.user.full_name).toBe('OTP Cashier');

    // Edit Account profile (Full Name) updates staff_users and logs STAFF_PROFILE_UPDATED
    const editRes = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: adminCookie,
      },
      body: JSON.stringify({
        full_name: 'OTP Cashier Updated',
        email,
        phone_number: '081234567803',
      }),
    });
    expect(editRes.status).toBe(200);
    const edited = (await editRes.json()) as { full_name: string };
    expect(edited.full_name).toBe('OTP Cashier Updated');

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

    // Login with new password succeeds directly while 2FA is not enabled
    const loginNewPwd = await loginStaffWithTotp(baseUrl, username, 'NewValid#2026');
    const activeSessionCookie = loginNewPwd.cookie;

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
        full_name: 'Rogue Dev',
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
      const cashierAuth = await loginStaffWithTotp(
        baseUrl,
        'cashier',
        'StarsGluCashier#2026',
        TEST_TOTP_SECRETS.cashier,
      );
      const idleCookie = cashierAuth.cookie;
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
    const emailAuth = await loginStaffWithTotp(
      baseUrl,
      'cashier@starsglu.id',
      'StarsGluCashier#2026',
      TEST_TOTP_SECRETS.cashier,
    );
    const sessionCookie = emailAuth.cookie;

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

  it('GET /api/v1/admin/staff/audit is DEVELOPER-only (403 for ADMIN/CASHIER) and supports WIB date filtering + pagination (Batch 2.5I Item #8 & #11)', async () => {
    const cashierAuditRes = await fetch(`${baseUrl}/api/v1/admin/staff/audit`, {
      headers: { cookie: cashierCookie },
    });
    expect(cashierAuditRes.status).toBe(403);

    const adminAuditRes = await fetch(`${baseUrl}/api/v1/admin/staff/audit`, {
      headers: { cookie: adminCookie },
    });
    expect(adminAuditRes.status).toBe(403);

    const devAuditRes = await fetch(`${baseUrl}/api/v1/admin/staff/audit?page=1&page_size=5`, {
      headers: { cookie: devCookie },
    });
    expect(devAuditRes.status).toBe(200);
    const payload = (await devAuditRes.json()) as PaginatedStaffAuditResponse;
    expect(Array.isArray(payload.items)).toBe(true);
    expect(payload.page).toBe(1);
    expect(payload.page_size).toBe(5);
    expect(payload.total).toBeGreaterThanOrEqual(2);
    expect(payload.total_pages).toBeGreaterThanOrEqual(1);
    expect(payload.items.some((entry) => entry.action === 'STAFF_EMAIL_OTP_VERIFIED')).toBe(true);
    expect(payload.items.every((entry) => entry.actor_full_name.trim().length > 0)).toBe(true);

    const specificDateRes = await fetch(
      `${baseUrl}/api/v1/admin/staff/audit?date_mode=SPECIFIC_DATE&specific_date=2026-12-01&page=1&page_size=10`,
      { headers: { cookie: devCookie } },
    );
    expect(specificDateRes.status).toBe(200);
    const specificPayload = (await specificDateRes.json()) as PaginatedStaffAuditResponse;
    expect(specificPayload.items.length).toBeGreaterThanOrEqual(1);
    expect(
      specificPayload.items.every((entry) => entry.created_at.startsWith('2026-12-01')),
    ).toBe(true);
  });

  it('enforces role-aware idle timeout defaults: 60 minutes (3600s) for CASHIER and 15 minutes (900s) for ADMIN/DEVELOPER (Item #27)', async () => {
    const prevIdleEnv = process.env.STAFF_IDLE_TIMEOUT_SECONDS;
    const prevCashierEnv = process.env.CASHIER_IDLE_TIMEOUT_SECONDS;
    const prevAdminEnv = process.env.ADMIN_IDLE_TIMEOUT_SECONDS;
    delete process.env.STAFF_IDLE_TIMEOUT_SECONDS;
    delete process.env.CASHIER_IDLE_TIMEOUT_SECONDS;
    delete process.env.ADMIN_IDLE_TIMEOUT_SECONDS;

    try {
      const cashierAuth = await loginStaffWithTotp(
        baseUrl,
        'cashier',
        'StarsGluCashier#2026',
        TEST_TOTP_SECRETS.cashier,
      );
      expect(cashierAuth.user.idle_timeout_seconds).toBe(3_600);
      const cashierSid = cashierAuth.cookie.split('=')[1]!;
      const cashierTtl = await redis.client.ttl(`staff:session:idle:${cashierSid}`);
      expect(cashierTtl).toBeGreaterThan(3_500);
      expect(cashierTtl).toBeLessThanOrEqual(3_600);

      const adminAuth = await loginStaffWithTotp(
        baseUrl,
        'admin',
        'StarsGluAdmin#2026',
        TEST_TOTP_SECRETS.admin,
      );
      expect(adminAuth.user.idle_timeout_seconds).toBe(900);
      const adminSid = adminAuth.cookie.split('=')[1]!;
      const adminTtl = await redis.client.ttl(`staff:session:idle:${adminSid}`);
      expect(adminTtl).toBeGreaterThan(850);
      expect(adminTtl).toBeLessThanOrEqual(900);

      const devAuth = await loginStaffWithTotp(
        baseUrl,
        'developer',
        'StarsGluDev#2026',
        TEST_TOTP_SECRETS.developer,
      );
      expect(devAuth.user.idle_timeout_seconds).toBe(900);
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
        full_name: 'Temp Delete Staff',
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

    const tempLogin1 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: tempUsername, password: 'StarsGlu#2026' }),
    });
    expect(tempLogin1.status).toBe(200);
    const tempLoginBody = (await tempLogin1.json()) as LoginChallengeResponse;
    assert.equal(tempLoginBody.status, 'AUTHENTICATED');
    const tempCookie = extractSetCookieHeader(tempLogin1);

    // Attach an order_audit_logs row pointing at tempUser.id
    const seededOrderId = '88888888-8888-4888-8888-888888888801';
    const auditLogRes = await pool.query<{ id: string }>(
      `INSERT INTO order_audit_logs (order_id, actor_type, actor_user_id, actor_full_name, actor_role, action)
       VALUES ($1, 'STAFF', $2, 'Temp Delete Staff', 'CASHIER', 'ORDER_STATUS_CHANGED')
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

      // order_audit_logs row preserved with actor_user_id = NULL + preserved username & full_name snapshots
      const preservedAudit = await pool.query<{
        actor_user_id: string | null;
        actor_username_snapshot: string | null;
        actor_full_name: string;
      }>(
        `SELECT actor_user_id, actor_username_snapshot, actor_full_name FROM order_audit_logs WHERE id = $1`,
        [insertedOrderAuditId],
      );
      expect(preservedAudit.rows[0]?.actor_user_id).toBeNull();
      expect(preservedAudit.rows[0]?.actor_username_snapshot).toBe(tempUsername);
      expect(preservedAudit.rows[0]?.actor_full_name).toBe('Temp Delete Staff');

      // staff_audit_logs recorded STAFF_DELETED and preserved previous logs for tempUsername
      const staffAuditRes = await fetch(`${baseUrl}/api/v1/admin/staff/audit?page=1&page_size=50`, {
        headers: { cookie: devCookie },
      });
      const staffAuditPayload = (await staffAuditRes.json()) as PaginatedStaffAuditResponse;
      expect(
        staffAuditPayload.items.some(
          (l) => l.action === 'STAFF_DELETED' && l.target_username === tempUsername,
        ),
      ).toBe(true);
      expect(
        staffAuditPayload.items.some(
          (l) => l.action === 'STAFF_EMAIL_OTP_VERIFIED' && l.target_username === tempUsername,
        ),
      ).toBe(true);
    } finally {
      await pool.query(`DELETE FROM order_audit_logs WHERE id = $1`, [insertedOrderAuditId]);
      await pool.query(`DELETE FROM staff_audit_logs WHERE target_username = $1`, [tempUsername]);
    }
  });

  it('supports opt-in QR-only RFC 6238 TOTP 2FA from Admin Staff, 8 backup codes, single-use recovery, rate-limit lockout, and Reset/Disable 2FA RBAC (Batch 2.5I Item #16)', async () => {
    // 1. Seeded accounts start with totp_enabled=false; neither /auth/me nor /admin/staff exposes secrets
    const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { cookie: devCookie } });
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as Record<string, unknown>;
    expect(meJson.totp_enabled).toBe(false);
    expect('totp_secret' in meJson).toBe(false);
    expect('totp_backup_codes_hash' in meJson).toBe(false);

    const staffListRes = await fetch(`${baseUrl}/api/v1/admin/staff`, {
      headers: { cookie: adminCookie },
    });
    expect(staffListRes.status).toBe(200);
    const staffRows = (await staffListRes.json()) as Array<Record<string, unknown>>;
    for (const row of staffRows) {
      expect('totp_secret' in row).toBe(false);
      expect('totp_backup_codes_hash' in row).toBe(false);
    }

    // 2. ADMIN cannot initiate or reset DEVELOPER 2FA (403 FORBIDDEN)
    const devRow = staffRows.find((r) => r.role === 'DEVELOPER');
    assert.ok(devRow && typeof devRow.id === 'string');
    const adminSetupDev2fa = await fetch(`${baseUrl}/api/v1/admin/staff/${devRow.id}/totp/setup`, {
      method: 'POST',
      headers: { cookie: adminCookie },
    });
    expect(adminSetupDev2fa.status).toBe(403);

    const adminResetDev2fa = await fetch(`${baseUrl}/api/v1/admin/staff/${devRow.id}/reset-2fa`, {
      method: 'POST',
      headers: { cookie: adminCookie },
    });
    expect(adminResetDev2fa.status).toBe(403);

    // 3. Create + Email-OTP verify a fresh CASHIER staff account (starts with totp_enabled: false)
    const suffix = Date.now().toString().slice(-6);
    const username = `totp_staff_${suffix}`;
    const email = `${username}@starsglu.id`;

    const createRes = await fetch(`${baseUrl}/api/v1/admin/staff`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        email,
        phone_number: '081234567877',
        username,
        full_name: 'TOTP Staff',
        role: 'CASHIER',
        password: 'StarsGlu#2026',
        retype_password: 'StarsGlu#2026',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; totp_enabled: boolean };
    createdUserIds.push(created.id);
    expect(created.totp_enabled).toBe(false);

    const mail = [...sentEmails].reverse().find((m) => m.to === email);
    assert.ok(mail);
    const otpVerifyRes = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/verify-otp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ otp_code: mail.otp }),
    });
    expect(otpVerifyRes.status).toBe(200);

    // 4. Before 2FA is opted-in, login signs in directly without a 2FA wall
    const pre2faLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password: 'StarsGlu#2026' }),
    });
    expect(pre2faLogin.status).toBe(200);
    const pre2faBody = (await pre2faLogin.json()) as LoginChallengeResponse;
    expect(pre2faBody.status).toBe('AUTHENTICATED');

    // 5. Admin initiates QR-only 2FA setup for the staff member (no raw secret or otpauth_url returned)
    const setupInitRes = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/totp/setup`, {
      method: 'POST',
      headers: { cookie: adminCookie },
    });
    expect(setupInitRes.status).toBe(200);
    const setupInitBody = (await setupInitRes.json()) as AdminTotpSetupResponse & Record<string, unknown>;
    expect('manual_secret' in setupInitBody).toBe(false);
    expect('otpauth_url' in setupInitBody).toBe(false);
    expect(setupInitBody.qr_code_data_url.startsWith('data:image/svg+xml;base64,')).toBe(true);

    const setupRedisRaw = await redis.client.get(`auth:admin-totp:setup:${setupInitBody.setup_token}`);
    assert.ok(setupRedisRaw);
    const { pendingSecret: encryptedPendingSecret } = JSON.parse(setupRedisRaw) as {
      pendingSecret: string;
    };
    expect(encryptedPendingSecret.startsWith('v1:')).toBe(true);
    const pendingSecret = decryptTotpSecret(encryptedPendingSecret, created.id);

    // Invalid 6-digit code during confirm is rejected (400 INVALID_TOTP_CODE)
    const validSetupCode = generateTotpCode(pendingSecret);
    const badSetupCode = validSetupCode === '000000' ? '999999' : '000000';
    const badConfirmRes = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/totp/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        setup_token: setupInitBody.setup_token,
        totp_code: badSetupCode,
      }),
    });
    expect(badConfirmRes.status).toBe(400);
    expect(((await badConfirmRes.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_TOTP_CODE',
    );

    // Valid code activates 2FA and returns 8 backup recovery codes
    const okConfirmRes = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/totp/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        setup_token: setupInitBody.setup_token,
        totp_code: validSetupCode,
      }),
    });
    expect(okConfirmRes.status).toBe(200);
    const setupBody = (await okConfirmRes.json()) as TotpSetupVerifyResponse;
    expect(setupBody.user.totp_enabled).toBe(true);
    expect(setupBody.backup_codes.length).toBe(8);

    // H-03: staff_users.totp_secret is stored encrypted (v1:...) with staff_users.id AAD, never plaintext
    const storedSecretRow = await pool.query<{ totp_secret: string | null }>(
      `SELECT totp_secret FROM staff_users WHERE id = $1`,
      [created.id],
    );
    const dbTotpSecret = storedSecretRow.rows[0]?.totp_secret;
    assert.ok(dbTotpSecret);
    expect(dbTotpSecret.startsWith('v1:')).toBe(true);
    expect(dbTotpSecret).not.toBe(pendingSecret);
    expect(decryptTotpSecret(dbTotpSecret, created.id)).toBe(pendingSecret);

    // Single-use setup token cannot be replayed
    const replaySetupRes = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/totp/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        setup_token: setupInitBody.setup_token,
        totp_code: validSetupCode,
      }),
    });
    expect(replaySetupRes.status).toBe(401);

    // 6. Now login returns TOTP_REQUIRED (no session cookie); invalid TOTP rejected; 5th wrong attempt locks out (429 TOTP_LOCKED)
    const step1Verify = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password: 'StarsGlu#2026' }),
    });
    expect(step1Verify.status).toBe(200);
    expect(step1Verify.headers.get('set-cookie')).toBeNull();
    const verifyChallenge = (await step1Verify.json()) as LoginChallengeResponse;
    assert.equal(verifyChallenge.status, 'TOTP_REQUIRED');

    const validLoginCode = generateTotpCode(pendingSecret);
    const wrongLoginCode = validLoginCode === '111111' ? '222222' : '111111';
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const failRes = await fetch(`${baseUrl}/api/v1/auth/totp/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          challenge_token: verifyChallenge.challenge_token,
          code: wrongLoginCode,
          use_backup_code: false,
        }),
      });
      expect(failRes.status).toBe(400);
    }
    const fifthFailRes = await fetch(`${baseUrl}/api/v1/auth/totp/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        challenge_token: verifyChallenge.challenge_token,
        code: wrongLoginCode,
        use_backup_code: false,
      }),
    });
    expect(fifthFailRes.status).toBe(429);
    expect(((await fifthFailRes.json()) as { error: { code: string } }).error.code).toBe(
      'TOTP_LOCKED',
    );

    // Clear Redis lockout to test backup recovery code single-use login
    await redis.client.del(`auth:totp:failed:${created.id}`);

    const backupStep1 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password: 'StarsGlu#2026' }),
    });
    const backupChallenge = (await backupStep1.json()) as LoginChallengeResponse;
    assert.equal(backupChallenge.status, 'TOTP_REQUIRED');

    const firstBackupCode = setupBody.backup_codes[0]!;
    const backupOkRes = await fetch(`${baseUrl}/api/v1/auth/totp/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        challenge_token: backupChallenge.challenge_token,
        code: firstBackupCode,
        use_backup_code: true,
      }),
    });
    expect(backupOkRes.status).toBe(200);
    const enrolledCookie = extractSetCookieHeader(backupOkRes);

    // Reusing the same backup recovery code fails (single-use)
    const backupReplayStep1 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password: 'StarsGlu#2026' }),
    });
    const backupReplayChallenge = (await backupReplayStep1.json()) as LoginChallengeResponse;
    assert.equal(backupReplayChallenge.status, 'TOTP_REQUIRED');
    const backupReplayRes = await fetch(`${baseUrl}/api/v1/auth/totp/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        challenge_token: backupReplayChallenge.challenge_token,
        code: firstBackupCode,
        use_backup_code: true,
      }),
    });
    expect(backupReplayRes.status).toBe(400);
    expect(((await backupReplayRes.json()) as { error: { code: string } }).error.code).toBe(
      'INVALID_BACKUP_CODE',
    );

    // 7. Admin Reset/Disable 2FA clears secret, revokes active sessions, logs TOTP_RESET_BY_ADMIN, and restores direct login
    const reset2faRes = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/reset-2fa`, {
      method: 'POST',
      headers: { cookie: adminCookie },
    });
    expect(reset2faRes.status).toBe(200);
    const resetBody = (await reset2faRes.json()) as { totp_enabled: boolean };
    expect(resetBody.totp_enabled).toBe(false);

    // Existing session was revoked immediately
    const meAfterReset2fa = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { cookie: enrolledCookie },
    });
    expect(meAfterReset2fa.status).toBe(401);

    // Next login signs in directly again
    const postResetLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password: 'StarsGlu#2026' }),
    });
    const postResetChallenge = (await postResetLogin.json()) as LoginChallengeResponse;
    expect(postResetChallenge.status).toBe('AUTHENTICATED');

    // Audit trail (DEVELOPER-only) contains TOTP_ENROLLED, TOTP_BACKUP_USED, and TOTP_RESET_BY_ADMIN with actor_full_name
    const auditAfterRes = await fetch(`${baseUrl}/api/v1/admin/staff/audit?page=1&page_size=50`, {
      headers: { cookie: devCookie },
    });
    const auditPayload = (await auditAfterRes.json()) as PaginatedStaffAuditResponse;
    const actionsForUser = new Set(
      auditPayload.items.filter((l) => l.target_username === username).map((l) => l.action),
    );
    expect(actionsForUser.has('TOTP_ENROLLED')).toBe(true);
    expect(actionsForUser.has('TOTP_BACKUP_USED')).toBe(true);
    expect(actionsForUser.has('TOTP_RESET_BY_ADMIN')).toBe(true);

    // Batch 2.5K Item #3: Multi-criteria filtering (Actor, Full Name, Action, wildcard escaping, DEVELOPER-only)
    const adminForbiddenAudit = await fetch(`${baseUrl}/api/v1/admin/staff/audit?actor=admin`, {
      headers: { cookie: adminCookie },
    });
    expect(adminForbiddenAudit.status).toBe(403);

    const filteredTotpReset = await fetch(
      `${baseUrl}/api/v1/admin/staff/audit?actor=admin&full_name=wulan&action=TOTP_RESET&page=1&page_size=20`,
      { headers: { cookie: devCookie } },
    );
    expect(filteredTotpReset.status).toBe(200);
    const filteredPayload = (await filteredTotpReset.json()) as PaginatedStaffAuditResponse;
    expect(
      filteredPayload.items.some(
        (l) =>
          l.target_username === username &&
          l.action === 'TOTP_RESET_BY_ADMIN' &&
          l.actor_username === 'admin' &&
          l.actor_full_name === 'Sari Wulandari',
      ),
    ).toBe(true);

    const mismatchFacetRes = await fetch(
      `${baseUrl}/api/v1/admin/staff/audit?actor=developer&action=TOTP_ENROLLED&page=1&page_size=20`,
      { headers: { cookie: devCookie } },
    );
    expect(mismatchFacetRes.status).toBe(200);
    const mismatchPayload = (await mismatchFacetRes.json()) as PaginatedStaffAuditResponse;
    expect(mismatchPayload.items.some((l) => l.target_username === username)).toBe(false);

    // Literal '%' in actor filter must be escaped and not match arbitrary usernames
    const wildcardRes = await fetch(
      `${baseUrl}/api/v1/admin/staff/audit?actor=%25&page=1&page_size=10`,
      { headers: { cookie: devCookie } },
    );
    expect(wildcardRes.status).toBe(200);
    const wildcardPayload = (await wildcardRes.json()) as PaginatedStaffAuditResponse;
    expect(wildcardPayload.total).toBe(0);
  });

  it('enforces per-username failed-login throttle across distinct IPs (M-03)', async () => {
    const targetUsername = `spray_target_${Date.now()}`;
    const ipPool = Array.from({ length: 15 }, (_, idx) => `198.51.100.${idx + 10}`);
    const userRateKey = `auth:login:failed:user:${targetUsername.toLowerCase()}`;

    try {
      for (const ip of ipPool) {
        await expect(
          loginStaff(pool, redis.client, {
            username: targetUsername,
            password: 'WrongPassword#2026',
            ip,
          }),
        ).rejects.toMatchObject({ statusCode: 401, code: 'INVALID_CREDENTIALS' });
      }

      // 16th attempt from a brand-new IP is blocked by the per-username throttle
      await expect(
        loginStaff(pool, redis.client, {
          username: targetUsername.toUpperCase(),
          password: 'WrongPassword#2026',
          ip: '203.0.113.77',
        }),
      ).rejects.toMatchObject({ statusCode: 429, code: 'RATE_LIMITED' });
    } finally {
      await redis.client.del(
        userRateKey,
        ...ipPool.map((ip) => `auth:login:failed:${ip}`),
        'auth:login:failed:203.0.113.77',
      );
    }
  });

  it('L-01: immediately revokes active staff sessions on role change via PATCH /role and PATCH /:id', async () => {
    const suffix = Date.now().toString().slice(-6);
    const username = `role_rev_${suffix}`;
    const email = `${username}@starsglu.test`;

    const createRes = await fetch(`${baseUrl}/api/v1/admin/staff`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        email,
        phone_number: '081234567891',
        username,
        full_name: 'Role Revoke Test',
        role: 'CASHIER',
        password: 'StarsGluRole#2026',
        retype_password: 'StarsGluRole#2026',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };
    createdUserIds.push(created.id);

    const otpMail = [...sentEmails].reverse().find((m) => m.to === email);
    assert.ok(otpMail, 'Expected OTP email for newly created staff user');
    const verifyRes = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/verify-otp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ otp_code: otpMail.otp }),
    });
    expect(verifyRes.status).toBe(200);

    // Log in as CASHIER and confirm /auth/me works
    const login1 = await loginStaffWithTotp(baseUrl, username, 'StarsGluRole#2026');
    const me1 = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { cookie: login1.cookie } });
    expect(me1.status).toBe(200);

    // Promote CASHIER -> ADMIN via PATCH /role -> existing session must immediately return 401
    const rolePatchRes = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}/role`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ role: 'ADMIN' }),
    });
    expect(rolePatchRes.status).toBe(200);
    const meAfterRolePatch = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { cookie: login1.cookie },
    });
    expect(meAfterRolePatch.status).toBe(401);

    // Re-login and verify PATCH /:id changing role ADMIN -> CASHIER also revokes active session
    const login2 = await loginStaffWithTotp(baseUrl, username, 'StarsGluRole#2026');
    const me2 = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { cookie: login2.cookie } });
    expect(me2.status).toBe(200);

    const profilePatchRes = await fetch(`${baseUrl}/api/v1/admin/staff/${created.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        email,
        phone_number: '081234567891',
        full_name: 'Role Revoke Test',
        role: 'CASHIER',
      }),
    });
    expect(profilePatchRes.status).toBe(200);
    const meAfterProfilePatch = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { cookie: login2.cookie },
    });
    expect(meAfterProfilePatch.status).toBe(401);
  });
});
