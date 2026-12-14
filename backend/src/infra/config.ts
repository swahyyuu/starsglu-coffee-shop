import type { FastifyCorsOptions } from '@fastify/cors';
import type { FastifyServerOptions } from 'fastify';

type FastifyTrustProxy = NonNullable<FastifyServerOptions['trustProxy']>;

const DEFAULT_DEV_CORS_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];
const DEFAULT_DEV_OTP_PEPPER = 'change-me-local-dev-otp-pepper-32chars';
const DEV_FALLBACK_TOTP_KEY = Buffer.from('starsglu-local-dev-totp-key-32b!', 'utf8');

const PLACEHOLDER_PATTERN = /change-me|-dev-|_dev_|dev_password/i;

export function isProductionEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production';
}

export function isPlaceholderSecret(value: string): boolean {
  return PLACEHOLDER_PATTERN.test(value.trim());
}

export function resolveEnvValue(
  envName: string,
  devDefault: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const raw = env[envName];
  if (raw !== undefined && raw.trim() !== '') {
    if (isProductionEnv(env) && isPlaceholderSecret(raw)) {
      throw new Error(`${envName} cannot use a dev or placeholder value in production.`);
    }
    return raw;
  }

  if (isProductionEnv(env)) {
    throw new Error(`${envName} must be set and non-empty in production.`);
  }

  return devDefault;
}

export function getOtpPepper(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.OTP_PEPPER;
  if (isProductionEnv(env)) {
    if (!raw || raw.trim().length < 32) {
      throw new Error('OTP_PEPPER must be at least 32 characters in production.');
    }
    if (isPlaceholderSecret(raw)) {
      throw new Error('OTP_PEPPER cannot use a dev or placeholder value in production.');
    }
    return raw;
  }

  if (raw !== undefined && raw.trim() !== '') {
    return raw;
  }
  return DEFAULT_DEV_OTP_PEPPER;
}

export function parseCorsOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.CORS_ORIGINS;
  if (!raw || raw.trim() === '') {
    if (isProductionEnv(env)) {
      throw new Error('CORS_ORIGINS must be set and non-empty in production.');
    }
    return [...DEFAULT_DEV_CORS_ORIGINS];
  }

  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (entries.length === 0) {
    if (isProductionEnv(env)) {
      throw new Error('CORS_ORIGINS must contain at least one explicit origin in production.');
    }
    return [...DEFAULT_DEV_CORS_ORIGINS];
  }

  const normalized: string[] = [];
  for (const entry of entries) {
    if (entry === '*') {
      throw new Error('CORS_ORIGINS cannot contain wildcard "*".');
    }
    let parsed: URL;
    try {
      parsed = new URL(entry);
    } catch {
      throw new Error(`Invalid origin in CORS_ORIGINS: "${entry}".`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`CORS_ORIGINS only allows http/https origins: "${entry}".`);
    }
    normalized.push(parsed.origin);
  }

  return normalized;
}

export function isAllowedOrigin(
  origin: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!origin || origin.trim() === '') {
    return false;
  }
  const allowed = parseCorsOrigins(env);
  return allowed.includes(origin);
}

export function buildCorsOptions(env: NodeJS.ProcessEnv = process.env): FastifyCorsOptions {
  return {
    origin: (origin, callback) => {
      // Same-origin / non-browser requests omit Origin; allow without emitting ACAO.
      if (!origin) {
        callback(null, true);
        return;
      }
      callback(null, isAllowedOrigin(origin, env));
    },
    credentials: true,
  };
}

export function parseTrustProxy(env: NodeJS.ProcessEnv = process.env): FastifyTrustProxy {
  const raw = env.TRUST_PROXY;
  if (!raw || raw.trim() === '' || raw.trim().toLowerCase() === 'false') {
    return false;
  }

  const trimmed = raw.trim();
  if (trimmed.toLowerCase() === 'true') {
    throw new Error(
      'TRUST_PROXY=true is forbidden; set TRUST_PROXY to false, a hop count (e.g. 1), or a comma-separated trusted CIDR/IP list.',
    );
  }

  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    if (!Number.isSafeInteger(hops) || hops < 0 || hops > 10) {
      throw new Error(`Invalid TRUST_PROXY hop count: "${trimmed}".`);
    }
    return hops === 0 ? false : (_address: string, hop: number) => hop < hops;
  }

  const entries = trimmed
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (entries.length === 0) {
    return false;
  }
  return entries;
}

export function parseTotpEncryptionKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const raw = env.TOTP_ENCRYPTION_KEY;
  if (!raw || raw.trim() === '') {
    if (isProductionEnv(env)) {
      throw new Error('TOTP_ENCRYPTION_KEY must be set in production (32-byte key).');
    }
    return DEV_FALLBACK_TOTP_KEY;
  }

  const trimmed = raw.trim();
  if (isProductionEnv(env) && isPlaceholderSecret(trimmed)) {
    throw new Error('TOTP_ENCRYPTION_KEY cannot use a dev or placeholder value in production.');
  }

  if (/^[a-f0-9]{64}$/i.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }

  if (/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    const decoded = Buffer.from(trimmed, 'base64');
    if (decoded.length === 32) {
      return decoded;
    }
  }

  if (Buffer.byteLength(trimmed, 'utf8') === 32) {
    return Buffer.from(trimmed, 'utf8');
  }

  throw new Error(
    'TOTP_ENCRYPTION_KEY must be a 32-byte key (64 hex characters, 44-char base64, or 32-byte UTF-8 string).',
  );
}

export function getAllowedPublicHosts(env: NodeJS.ProcessEnv = process.env): string[] | null {
  const rawHosts = env.ALLOWED_PUBLIC_HOSTS?.trim();
  if (rawHosts) {
    return rawHosts
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter((h) => h.length > 0);
  }

  const rawOrigins = env.CORS_ORIGINS?.trim();
  if (rawOrigins) {
    const hosts = new Set<string>();
    for (const origin of parseCorsOrigins(env)) {
      const parsed = new URL(origin);
      hosts.add(parsed.host.toLowerCase());
      hosts.add(parsed.hostname.toLowerCase());
    }
    return Array.from(hosts);
  }

  return isProductionEnv(env) ? [] : null;
}

export function validateProductionRedisUrl(rawUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('REDIS_URL must be a valid redis:// or rediss:// URL in production.');
  }

  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error('REDIS_URL must use redis:// or rediss:// in production.');
  }

  if (!parsed.password || decodeURIComponent(parsed.password).trim() === '') {
    throw new Error('REDIS_URL must include non-empty password credentials in production.');
  }

  if (isPlaceholderSecret(decodeURIComponent(parsed.password))) {
    throw new Error('REDIS_URL cannot use a dev or placeholder password in production.');
  }
}

export function validateRuntimeConfig(env: NodeJS.ProcessEnv = process.env): void {
  const errors: string[] = [];

  const capture = (fn: () => unknown) => {
    try {
      fn();
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  };

  capture(() => parseCorsOrigins(env));
  capture(() => parseTrustProxy(env));

  if (isProductionEnv(env) || (env.TOTP_ENCRYPTION_KEY && env.TOTP_ENCRYPTION_KEY.trim() !== '')) {
    capture(() => parseTotpEncryptionKey(env));
  }

  if (!isProductionEnv(env)) {
    if (errors.length > 0) {
      throw new Error(`Invalid runtime configuration:\n- ${errors.join('\n- ')}`);
    }
    return;
  }

  capture(() => getOtpPepper(env));
  capture(() => {
    const redisUrl = resolveEnvValue('REDIS_URL', '', env);
    validateProductionRedisUrl(redisUrl);
  });
  for (const name of [
    'DATABASE_URL',
    'MINIO_ROOT_USER',
    'MINIO_ROOT_PASSWORD',
    'SMTP_HOST',
    'SMTP_USER',
    'SMTP_PASS',
    'SMTP_FROM',
  ]) {
    capture(() => resolveEnvValue(name, '', env));
  }

  capture(() => {
    const portRaw = resolveEnvValue('SMTP_PORT', '', env);
    const port = Number(portRaw.trim());
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`SMTP_PORT must be a valid TCP port (1-65535), received "${portRaw}".`);
    }
  });

  if (errors.length > 0) {
    throw new Error(`Production configuration validation failed:\n- ${errors.join('\n- ')}`);
  }
}
