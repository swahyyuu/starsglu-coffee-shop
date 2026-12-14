import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import type { FastifyRequest } from 'fastify';
import {
  getOtpPepper,
  isAllowedOrigin,
  parseCorsOrigins,
  parseTotpEncryptionKey,
  parseTrustProxy,
  validateRuntimeConfig,
} from '../../src/infra/config.js';
import {
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
} from '../../src/modules/auth/totp.service.js';
import { resolveDefaultUniversalMenuQrUrl } from '../../src/modules/tables/tables.routes.js';

function makeValidProdEnv(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://starsglu_prod:StrongDbSecret!2026@pg.internal:5432/starsglu',
    REDIS_URL: 'redis://:StrongRedisSecret!2026@redis.internal:6379',
    OTP_PEPPER: '9f8e7d6c5b4a392817263544536271809f8e7d6c5b4a3928',
    TOTP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
    CORS_ORIGINS: 'https://cafe.starsglu.id',
    MINIO_ROOT_USER: 'starsglu_prod_minio',
    MINIO_ROOT_PASSWORD: 'StrongMinioPassword!2026',
    SMTP_HOST: 'smtp.resend.com',
    SMTP_PORT: '587',
    SMTP_USER: 'resend',
    SMTP_PASS: 're_prod_secret_token_value',
    SMTP_FROM: 'noreply@starsglu.id',
    TRUST_PROXY: '1',
  };
}

test('H-01: isAllowedOrigin enforces CORS_ORIGINS allowlist and rejects wildcard in production', () => {
  const devEnv: NodeJS.ProcessEnv = { NODE_ENV: 'development' };
  assert.equal(isAllowedOrigin('http://localhost:5173', devEnv), true);
  assert.equal(isAllowedOrigin('http://127.0.0.1:5173', devEnv), true);
  assert.equal(isAllowedOrigin('https://evil.starsglu.id', devEnv), false);
  assert.equal(isAllowedOrigin(undefined, devEnv), false);

  const prodEnv: NodeJS.ProcessEnv = {
    NODE_ENV: 'production',
    CORS_ORIGINS: 'https://cafe.starsglu.id, https://pos.starsglu.id/',
  };
  assert.equal(isAllowedOrigin('https://cafe.starsglu.id', prodEnv), true);
  assert.equal(isAllowedOrigin('https://pos.starsglu.id', prodEnv), true);
  assert.equal(isAllowedOrigin('https://marketing.starsglu.id', prodEnv), false);

  assert.throws(
    () => parseCorsOrigins({ NODE_ENV: 'production', CORS_ORIGINS: '' }),
    /CORS_ORIGINS/,
  );
  assert.throws(
    () => parseCorsOrigins({ NODE_ENV: 'production', CORS_ORIGINS: '*' }),
    /wildcard/,
  );
});

test('H-02: validateRuntimeConfig fails fast in production on missing, blank, or placeholder secrets', () => {
  assert.doesNotThrow(() => validateRuntimeConfig(makeValidProdEnv()));
  assert.doesNotThrow(() => validateRuntimeConfig({ NODE_ENV: 'development' }));

  const missingKey = makeValidProdEnv();
  delete missingKey.TOTP_ENCRYPTION_KEY;
  assert.throws(() => validateRuntimeConfig(missingKey), /TOTP_ENCRYPTION_KEY/);

  const blankPepper = { ...makeValidProdEnv(), OTP_PEPPER: '   ' };
  assert.throws(() => validateRuntimeConfig(blankPepper), /OTP_PEPPER/);

  const placeholderDb = {
    ...makeValidProdEnv(),
    DATABASE_URL: 'postgresql://starsglu:starsglu_dev_password@localhost:5432/starsglu',
  };
  assert.throws(() => validateRuntimeConfig(placeholderDb), /DATABASE_URL/);

  const placeholderSmtp = { ...makeValidProdEnv(), SMTP_PASS: 'change-me-smtp' };
  assert.throws(() => validateRuntimeConfig(placeholderSmtp), /SMTP_PASS/);

  for (const badRedisUrl of [
    'redis://redis.internal:6379',
    'rediss://redis.internal:6379',
    'redis://:@redis.internal:6379',
    'redis://default:@redis.internal:6379',
    'redis://:starsglu_redis_dev_password@redis.internal:6379',
    'http://:secret@redis.internal:6379',
  ]) {
    assert.throws(
      () => validateRuntimeConfig({ ...makeValidProdEnv(), REDIS_URL: badRedisUrl }),
      /REDIS_URL/,
    );
  }

  assert.doesNotThrow(() =>
    validateRuntimeConfig({
      ...makeValidProdEnv(),
      REDIS_URL: 'rediss://default:StrongRedisSecret!2026@redis.internal:6379',
    }),
  );

  const prevNodeEnv = process.env.NODE_ENV;
  const prevPepper = process.env.OTP_PEPPER;
  try {
    process.env.NODE_ENV = 'production';
    process.env.OTP_PEPPER = '';
    assert.throws(() => getOtpPepper(), /OTP_PEPPER/);
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevPepper === undefined) delete process.env.OTP_PEPPER;
    else process.env.OTP_PEPPER = prevPepper;
  }
});

test('H-03: AES-256-GCM TOTP secret encryption binds staffUserId as AAD and rejects tampering', () => {
  const prevKey = process.env.TOTP_ENCRYPTION_KEY;
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.TOTP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
  process.env.NODE_ENV = 'test';

  try {
    assert.equal(parseTotpEncryptionKey().length, 32);

    const staffId = '44444444-4444-4444-8444-444444444401';
    const otherStaffId = '44444444-4444-4444-8444-444444444402';
    const rawSecret = generateTotpSecret();

    const encrypted = encryptTotpSecret(rawSecret, staffId);
    assert.ok(encrypted.startsWith('v1:'));
    assert.equal(encrypted.split(':').length, 4);
    assert.ok(!encrypted.includes(rawSecret));

    assert.equal(decryptTotpSecret(encrypted, staffId), rawSecret);
    assert.throws(() => decryptTotpSecret(encrypted, otherStaffId));

    const parts = encrypted.split(':');
    const tamperedCiphertext = `${parts[0]}:${parts[1]}:${parts[2]}:${parts[3]!.slice(0, -2)}ff`;
    assert.throws(() => decryptTotpSecret(tamperedCiphertext, staffId));

    // Legacy plaintext read compatibility in non-production
    assert.equal(decryptTotpSecret(rawSecret, staffId), rawSecret);
  } finally {
    if (prevKey === undefined) delete process.env.TOTP_ENCRYPTION_KEY;
    else process.env.TOTP_ENCRYPTION_KEY = prevKey;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  }
});

test('M-01 & M-05: parseTrustProxy rejects unbounded true and QR host resolution enforces allowed hosts', () => {
  assert.equal(parseTrustProxy({ TRUST_PROXY: '' }), false);
  const oneHop = parseTrustProxy({ TRUST_PROXY: '1' });
  assert.equal(typeof oneHop, 'function');
  if (typeof oneHop === 'function') {
    assert.equal(oneHop('10.0.0.1', 0), true);
    assert.equal(oneHop('203.0.113.5', 1), false);
  }
  assert.deepEqual(parseTrustProxy({ TRUST_PROXY: '10.0.0.0/8, 127.0.0.1' }), [
    '10.0.0.0/8',
    '127.0.0.1',
  ]);
  assert.throws(() => parseTrustProxy({ TRUST_PROXY: 'true' }), /TRUST_PROXY=true/);

  const prevAllowed = process.env.ALLOWED_PUBLIC_HOSTS;
  const prevPublic = process.env.PUBLIC_APP_URL;
  delete process.env.PUBLIC_APP_URL;
  process.env.ALLOWED_PUBLIC_HOSTS = 'cafe.starsglu.id';
  try {
    const forgedReq = {
      headers: {
        'x-forwarded-host': 'evil.attacker.test',
        'x-forwarded-proto': 'https',
        host: 'cafe.starsglu.id',
      },
      protocol: 'https',
    } as unknown as FastifyRequest;

    assert.equal(resolveDefaultUniversalMenuQrUrl(forgedReq), 'https://cafe.starsglu.id/menu');

    const untrustedBothReq = {
      headers: {
        'x-forwarded-host': 'evil.attacker.test',
        host: 'unknown.attacker.test',
      },
      protocol: 'http',
    } as unknown as FastifyRequest;
    assert.equal(resolveDefaultUniversalMenuQrUrl(untrustedBothReq), '/menu');
  } finally {
    if (prevAllowed === undefined) delete process.env.ALLOWED_PUBLIC_HOSTS;
    else process.env.ALLOWED_PUBLIC_HOSTS = prevAllowed;
    if (prevPublic === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = prevPublic;
  }
});
