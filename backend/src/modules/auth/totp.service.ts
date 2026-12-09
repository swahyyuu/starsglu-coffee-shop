import crypto from 'node:crypto';
import {
  base32Decode,
  base32Encode,
  buildTotpOtpAuthUrl,
  computeHotpFromHmac,
  encodeCounterBytes,
  generateQrSvg,
  generateQrSvgDataUrl,
  normalizeBackupCode,
  TOTP_BACKUP_CODE_COUNT,
  TOTP_DIGITS,
  TOTP_STEP_SECONDS,
  TOTP_WINDOW_STEPS,
} from '@starsglu/contracts';

const BACKUP_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function getTotpPepper(): string {
  return process.env.OTP_PEPPER ?? 'change-me-local-dev-otp-pepper-32chars';
}

function constantTimeUtf8Equals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Generates a 160-bit (20-byte) crypto-random Base32 TOTP secret (32 Base32 chars).
 */
export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

/**
 * Computes a 6-digit RFC 6238 TOTP code (SHA-1, 30s step) using Node crypto HMAC-SHA1.
 */
export function generateTotpCode(
  secret: string,
  timestampMs: number = Date.now(),
  stepOffset: number = 0,
): string {
  const counter = Math.floor(timestampMs / 1000 / TOTP_STEP_SECONDS) + stepOffset;
  const key = Buffer.from(base32Decode(secret));
  const hmac = crypto.createHmac('sha1', key).update(encodeCounterBytes(counter)).digest();
  return computeHotpFromHmac(hmac, TOTP_DIGITS);
}

/**
 * Verifies a 6-digit RFC 6238 TOTP code with +-1 step (+-30s) tolerance in constant time.
 */
export function verifyTotpCode(
  secret: string,
  code: string,
  timestampMs: number = Date.now(),
  windowSteps: number = TOTP_WINDOW_STEPS,
): boolean {
  const trimmed = code.trim();
  if (!/^\d{6}$/.test(trimmed)) {
    return false;
  }

  let matched = false;
  for (let offset = -windowSteps; offset <= windowSteps; offset += 1) {
    const candidate = generateTotpCode(secret, timestampMs, offset);
    if (constantTimeUtf8Equals(candidate, trimmed)) {
      matched = true;
    }
  }
  return matched;
}

export function buildOtpAuthUri(username: string, secret: string): string {
  return buildTotpOtpAuthUrl(username, secret);
}

export function generateTotpQrSvg(otpauthUri: string): string {
  return generateQrSvg(otpauthUri);
}

export function generateTotpQrDataUrl(otpauthUri: string): string {
  return generateQrSvgDataUrl(otpauthUri);
}

/**
 * Generates N single-use backup recovery codes formatted XXXX-XXXX from an unambiguous alphabet.
 */
export function generateBackupRecoveryCodes(count: number = TOTP_BACKUP_CODE_COUNT): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    let raw = '';
    for (let j = 0; j < 8; j += 1) {
      raw += BACKUP_CODE_ALPHABET[crypto.randomInt(0, BACKUP_CODE_ALPHABET.length)]!;
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
  }
  return codes;
}

export function hashBackupCode(code: string): string {
  const normalized = normalizeBackupCode(code);
  return crypto
    .createHash('sha256')
    .update(`${normalized}${getTotpPepper()}`)
    .digest('hex');
}

export function verifyAndConsumeBackupCodeHash(
  code: string,
  storedHashes: readonly string[],
): { valid: boolean; remainingHashes: string[] } {
  const normalized = normalizeBackupCode(code);
  if (normalized.length < 6 || storedHashes.length === 0) {
    return { valid: false, remainingHashes: [...storedHashes] };
  }

  const candidateHash = hashBackupCode(normalized);
  const candidateBuf = Buffer.from(candidateHash, 'hex');
  let matchedIndex = -1;

  for (let i = 0; i < storedHashes.length; i += 1) {
    const stored = storedHashes[i]!;
    if (!/^[a-f0-9]{64}$/i.test(stored)) continue;
    const storedBuf = Buffer.from(stored, 'hex');
    if (storedBuf.length === candidateBuf.length && crypto.timingSafeEqual(candidateBuf, storedBuf)) {
      if (matchedIndex === -1) {
        matchedIndex = i;
      }
    }
  }

  if (matchedIndex === -1) {
    return { valid: false, remainingHashes: [...storedHashes] };
  }

  const remainingHashes = storedHashes.filter((_, idx) => idx !== matchedIndex);
  return { valid: true, remainingHashes };
}
