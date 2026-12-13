import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateCashChangeDenominations,
  formatIdr,
  RUPIAH_DENOMINATIONS,
} from '../../../frontend/src/shared/idr.ts';

test('formatIdr formats integer IDR without floating-point drift', () => {
  assert.equal(formatIdr(0), 'Rp 0');
  assert.equal(formatIdr(69_000), 'Rp 69.000');
  assert.equal(formatIdr(1_250_500), 'Rp 1.250.500');
  assert.equal(formatIdr(-5_000), '-Rp 5.000');
  assert.throws(() => formatIdr(69.5), RangeError);
});

test('calculateCashChangeDenominations breaks change across all Rupiah denominations', () => {
  assert.deepEqual([...RUPIAH_DENOMINATIONS], [
    100_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000, 500, 200, 100,
  ]);

  assert.deepEqual(calculateCashChangeDenominations(100_000, 69_000), {
    change_idr: 31_000,
    denominations: [
      { denomination: 20_000, count: 1 },
      { denomination: 10_000, count: 1 },
      { denomination: 1_000, count: 1 },
    ],
    unbreakable_remainder_idr: 0,
  });

  // Unrounded cash edge case with remainder < Rp 100
  assert.deepEqual(calculateCashChangeDenominations(100_000, 68_534), {
    change_idr: 31_466,
    denominations: [
      { denomination: 20_000, count: 1 },
      { denomination: 10_000, count: 1 },
      { denomination: 1_000, count: 1 },
      { denomination: 200, count: 2 },
    ],
    unbreakable_remainder_idr: 66,
  });

  assert.throws(() => calculateCashChangeDenominations(50_000, 69_000), RangeError);
});
