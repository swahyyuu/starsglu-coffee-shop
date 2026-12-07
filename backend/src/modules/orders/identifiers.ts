import crypto from 'node:crypto';
import { formatWibDateKey } from '@starsglu/contracts';

const UNAMBIGUOUS_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const ALPHABET_LEN = UNAMBIGUOUS_ALPHABET.length; // 30
const MAX_UNBIASED_BYTE = Math.floor(256 / ALPHABET_LEN) * ALPHABET_LEN; // 240

function randomUnambiguousChars(length: number): string {
  let result = '';
  while (result.length < length) {
    const buf = crypto.randomBytes(length * 2);
    for (let i = 0; i < buf.length && result.length < length; i += 1) {
      const byte = buf[i]!;
      if (byte < MAX_UNBIASED_BYTE) {
        result += UNAMBIGUOUS_ALPHABET[byte % ALPHABET_LEN];
      }
    }
  }
  return result;
}

export function generateSlipCode(): string {
  return `SLIP-${randomUnambiguousChars(4)}`;
}

export function generateReceiptLookupCode(): string {
  return `SGC-${randomUnambiguousChars(8)}`;
}

export function generateInvoiceNumber(now: Date = new Date()): string {
  return `INV-${formatWibDateKey(now)}-${randomUnambiguousChars(6)}`;
}
