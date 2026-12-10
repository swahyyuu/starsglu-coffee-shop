// Unified order + tracking code (Rule A1): 6 chars; legacy 8-char codes still resolve.
export const SGC_CODE_REGEX = /^SGC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}(?:[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{2})?$/;
export const INVOICE_NUMBER_REGEX = /^INV-\d{8}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;
export const TABLE_CODE_REGEX = /^[A-Z0-9_-]{2,10}$/;
export const COUPON_CODE_REGEX = /^[A-Z0-9_-]{3,32}$/;
export const PHONE_ID_REGEX = /^(\+62|62|0)[0-9]{8,13}$/;
export const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,50}$/;
export const OTP_CODE_REGEX = /^[0-9]{6}$/;
export const PASSWORD_SYMBOL_REGEX = /[!@#$%^&*()_+\-=[\]{}|;:,.<>?]/;

export interface PasswordStrengthChecks {
  minLength: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasDigit: boolean;
  hasSymbol: boolean;
}

export interface PasswordStrengthResult {
  valid: boolean;
  checks: PasswordStrengthChecks;
}

export type PasswordStrengthLevel = 'low' | 'medium' | 'strong';

export interface PasswordStrengthSignal extends PasswordStrengthResult {
  level: PasswordStrengthLevel;
  label: 'Low' | 'Medium' | 'Strong';
  metCount: number;
}

/**
 * Enforces staff password policy:
 * >= 10 characters, at least 1 uppercase, 1 lowercase, 1 digit, and 1 symbol.
 */
export function validatePasswordStrength(password: string): PasswordStrengthResult {
  const checks: PasswordStrengthChecks = {
    minLength: password.length >= 10,
    hasUpper: /[A-Z]/.test(password),
    hasLower: /[a-z]/.test(password),
    hasDigit: /[0-9]/.test(password),
    hasSymbol: PASSWORD_SYMBOL_REGEX.test(password),
  };

  return {
    valid:
      checks.minLength &&
      checks.hasUpper &&
      checks.hasLower &&
      checks.hasDigit &&
      checks.hasSymbol,
    checks,
  };
}

/** Computes a live Low / Medium / Strong signal from the 5 complexity checks. */
export function getPasswordStrengthSignal(password: string): PasswordStrengthSignal {
  const result = validatePasswordStrength(password);
  const metCount = Object.values(result.checks).filter(Boolean).length;
  if (result.valid) {
    return { ...result, level: 'strong', label: 'Strong', metCount };
  }
  if (metCount >= 3) {
    return { ...result, level: 'medium', label: 'Medium', metCount };
  }
  return { ...result, level: 'low', label: 'Low', metCount };
}

export type QrTargetValidationResult =
  | { ok: true; url: string }
  | { ok: false; message: string };

/**
 * Validates and normalizes an http/https Universal QR target URL, stripping query/hash
 * and trailing slashes so per-table `?table=<CODE>` URLs never emit trailing `?` or duplicate params.
 */
export function validateAndNormalizeQrTargetUrl(rawUrl: string): QrTargetValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, message: 'Universal QR target URL cannot be empty.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      message: 'Enter a valid URL starting with http:// or https:// (e.g. https://cafe.starsglu.com/menu).',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      message: 'Universal QR target URL must use http:// or https://.',
    };
  }

  if (!parsed.hostname) {
    return { ok: false, message: 'Universal QR target URL must include a valid host.' };
  }

  parsed.search = '';
  parsed.hash = '';
  const cleanPathname = parsed.pathname.replace(/\/+$/, '');
  const normalized = `${parsed.origin}${cleanPathname === '' ? '' : cleanPathname}`;

  return { ok: true, url: normalized };
}

export function buildPerTableQrUrl(universalQrTarget: string, tableCode: string): string {
  const normalized = validateAndNormalizeQrTargetUrl(universalQrTarget);
  const base = normalized.ok
    ? normalized.url
    : universalQrTarget.trim().split('#')[0]!.split('?')[0]!.replace(/\/+$/, '');
  return `${base}?table=${encodeURIComponent(tableCode)}`;
}
