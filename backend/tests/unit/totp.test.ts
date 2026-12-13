import assert from 'node:assert/strict';
import test from 'node:test';
import {
  base32Decode,
  base32Encode,
  buildTotpOtpAuthUrl,
  generateTotpCode,
  normalizeBackupCode,
  verifyTotpCode,
} from '../../../shared/contracts/totp.ts';
import {
  generateQrSvg,
  generateQrSvgDataUrl,
} from '../../../shared/contracts/qrSvg.ts';
import {
  decodeQrPayloadFromDataUrl,
  decodeTotpSecretFromQrDataUrl,
} from '../../../frontend/tests/e2e/helpers/totp.ts';

// RFC 6238 Appendix B test secret: ASCII "12345678901234567890" -> Base32 "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
const RFC6238_SHA1_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('Base32 encode/decode roundtrips RFC 4648 bytes accurately', () => {
  const bytes = new TextEncoder().encode('12345678901234567890');
  const encoded = base32Encode(bytes);
  assert.equal(encoded, RFC6238_SHA1_SECRET);
  assert.deepEqual(base32Decode(encoded), bytes);
});

test('RFC 6238 SHA-1 TOTP matches official test vectors (6 digits, 30s step)', () => {
  // RFC 6238 Table 1 (8-digit values truncated to last 6 digits):
  // t = 59s -> 94287082 => 287082
  assert.equal(generateTotpCode(RFC6238_SHA1_SECRET, 59 * 1000), '287082');
  // t = 1111111109s -> 07081804 => 081804
  assert.equal(generateTotpCode(RFC6238_SHA1_SECRET, 1_111_111_109 * 1000), '081804');
  // t = 1234567890s -> 89005924 => 005924
  assert.equal(generateTotpCode(RFC6238_SHA1_SECRET, 1_234_567_890 * 1000), '005924');
  // t = 2000000000s -> 69279037 => 279037
  assert.equal(generateTotpCode(RFC6238_SHA1_SECRET, 2_000_000_000 * 1000), '279037');
});

test('verifyTotpCode honors +-1 step (+-30s) window tolerance and rejects outside window', () => {
  const secret = 'STARSGLUPOS2FASECRETTESTKEY23456';
  const nowMs = 1_760_000_000_000;
  const currentCode = generateTotpCode(secret, nowMs, 0);
  const prevStepCode = generateTotpCode(secret, nowMs, -1);
  const nextStepCode = generateTotpCode(secret, nowMs, 1);
  const staleStepCode = generateTotpCode(secret, nowMs, -2);
  const futureStepCode = generateTotpCode(secret, nowMs, 2);

  assert.equal(verifyTotpCode(secret, currentCode, nowMs, 1), true);
  assert.equal(verifyTotpCode(secret, prevStepCode, nowMs, 1), true);
  assert.equal(verifyTotpCode(secret, nextStepCode, nowMs, 1), true);
  assert.equal(verifyTotpCode(secret, staleStepCode, nowMs, 1), false);
  assert.equal(verifyTotpCode(secret, futureStepCode, nowMs, 1), false);
  assert.equal(verifyTotpCode(secret, 'abcdef', nowMs, 1), false);
  assert.equal(verifyTotpCode(secret, '12345', nowMs, 1), false);
});

test('otpauth URI, backup code normalization, and offline QR SVG generation work with zero network', () => {
  const secret = 'STARSGLUADM2FASECRETTESTKEY23456';
  const uri = buildTotpOtpAuthUrl('sari_admin', secret);
  assert.ok(uri.startsWith('otpauth://totp/StarsGlu%20Cafe:sari_admin?'));
  assert.ok(uri.includes(`secret=${secret}`));
  assert.ok(uri.includes('issuer=StarsGlu%20Cafe'));

  const svg = generateQrSvg(uri);
  assert.ok(svg.startsWith('<svg '));
  assert.ok(svg.includes('</svg>'));

  const dataUrl = generateQrSvgDataUrl(uri);
  assert.ok(dataUrl.startsWith('data:image/svg+xml;base64,'));
  assert.equal(decodeQrPayloadFromDataUrl(dataUrl), uri);
  assert.equal(decodeTotpSecretFromQrDataUrl(dataUrl), secret);

  assert.equal(normalizeBackupCode(' 8k4m-9p2x '), '8K4M9P2X');
});
