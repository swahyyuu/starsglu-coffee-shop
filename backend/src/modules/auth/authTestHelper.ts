import assert from 'node:assert/strict';
import { generateTotpCode, type LoginChallengeResponse, type StaffUserDto } from '@starsglu/contracts';

export const TEST_TOTP_SECRETS = {
  developer: process.env.SEED_DEV_TOTP_SECRET ?? 'STARSGLUDEV2FASECRETTESTKEY23456',
  admin: process.env.SEED_ADMIN_TOTP_SECRET ?? 'STARSGLUADM2FASECRETTESTKEY23456',
  cashier: process.env.SEED_CASHIER_TOTP_SECRET ?? 'STARSGLUPOS2FASECRETTESTKEY23456',
} as const;

export function extractSessionCookie(res: Response, cookieName = 'starsglu_staff_sid'): string {
  const raw = res.headers.get('set-cookie');
  assert.ok(raw, `Expected Set-Cookie header for ${cookieName}`);
  const match = raw.match(new RegExp(`${cookieName}=([^;]+)`));
  assert.ok(match?.[1], `Expected ${cookieName} cookie pair`);
  return `${cookieName}=${match[1]}`;
}

export async function loginStaffWithTotp(
  baseUrl: string,
  username: string,
  password: string,
  totpSecret?: string,
): Promise<{ cookie: string; user: StaffUserDto }> {
  const step1Res = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(step1Res.status, 200, `Expected 200 on Step 1 login for ${username}`);

  const challenge = (await step1Res.json()) as LoginChallengeResponse;
  if (challenge.status === 'AUTHENTICATED') {
    const cookie = extractSessionCookie(step1Res);
    return { cookie, user: challenge.user };
  }

  assert.equal(
    step1Res.headers.get('set-cookie'),
    null,
    'Step 1 login must NOT grant session cookie before 2FA verification',
  );
  assert.equal(challenge.status, 'TOTP_REQUIRED');
  assert.ok(totpSecret, `Expected totpSecret when TOTP_REQUIRED is returned for ${username}`);

  const code = generateTotpCode(totpSecret);
  const step2Res = await fetch(`${baseUrl}/api/v1/auth/totp/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      challenge_token: challenge.challenge_token,
      code,
      use_backup_code: false,
    }),
  });
  assert.equal(step2Res.status, 200, `Expected 200 on Step 2 TOTP verify for ${username}`);

  const cookie = extractSessionCookie(step2Res);
  const user = (await step2Res.json()) as StaffUserDto;
  return { cookie, user };
}
