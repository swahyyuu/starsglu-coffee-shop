import { generateTotpCode } from '@starsglu/contracts';

export const TEST_TOTP_SECRETS = {
  developer: process.env.SEED_DEV_TOTP_SECRET ?? 'STARSGLUDEV2FASECRETTESTKEY23456',
  admin: process.env.SEED_ADMIN_TOTP_SECRET ?? 'STARSGLUADM2FASECRETTESTKEY23456',
  cashier: process.env.SEED_CASHIER_TOTP_SECRET ?? 'STARSGLUPOS2FASECRETTESTKEY23456',
} as const;

export function getTestTotpSecretForIdentifier(identifier: string): string | null {
  const normalized = identifier.trim().toLowerCase();
  if (normalized === 'developer' || normalized === 'developer@starsglu.id') {
    return TEST_TOTP_SECRETS.developer;
  }
  if (normalized === 'admin' || normalized === 'admin@starsglu.id') {
    return TEST_TOTP_SECRETS.admin;
  }
  if (normalized === 'cashier' || normalized === 'cashier@starsglu.id') {
    return TEST_TOTP_SECRETS.cashier;
  }
  return null;
}

export function computeTestTotpCode(secret: string, nowMs: number = Date.now()): string {
  return generateTotpCode(secret, nowMs);
}
