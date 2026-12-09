import { expect, test, type APIRequestContext } from '@playwright/test';
import { computeTestTotpCode, TEST_TOTP_SECRETS } from '../helpers/totp';

const CAPPUCCINO_PRODUCT_ID = '22222222-2222-4222-8222-222222222201';
const CAPPUCCINO_HOT_OPTION_ID = '66666666-6666-4666-8666-000001000101';
const CAPPUCCINO_REGULAR_OPTION_ID = '66666666-6666-4666-8666-000001000201';

const CASHIER_USER = 'cashier';
const CASHIER_PASS = 'StarsGluCashier#2026';

async function loginCashierApi(request: APIRequestContext): Promise<void> {
  const step1 = await request.post('/api/v1/auth/login', {
    data: { username: CASHIER_USER, password: CASHIER_PASS },
  });
  expect(step1.status()).toBe(200);
  const challenge = (await step1.json()) as { status: string; challenge_token?: string };
  if (challenge.status === 'AUTHENTICATED') {
    return;
  }
  expect(challenge.status).toBe('TOTP_REQUIRED');

  const step2 = await request.post('/api/v1/auth/totp/verify', {
    data: {
      challenge_token: challenge.challenge_token,
      code: computeTestTotpCode(TEST_TOTP_SECRETS.cashier),
      use_backup_code: false,
    },
  });
  expect(step2.status()).toBe(200);
}

test.describe('Stage 2 Live API Concurrency Guarantees (@live)', () => {
  test('@live single-use FLASH10 coupon allows exactly one 201 and one 409 COUPON_QUOTA_EXHAUSTED under parallel submit', async ({
    browser,
    request,
  }) => {
    const cashierCtx = await browser.newContext();
    await loginCashierApi(cashierCtx.request);

    const payload = {
      table_code: 'T05',
      customer_name: 'Concurrency Guest',
      payment_method: 'CASH',
      coupon_code: 'FLASH10',
      items: [
        {
          product_id: CAPPUCCINO_PRODUCT_ID,
          option_ids: [CAPPUCCINO_HOT_OPTION_ID, CAPPUCCINO_REGULAR_OPTION_ID],
          quantity: 1,
          optional_request: null,
        },
      ],
    };

    const [resA, resB] = await Promise.all([
      request.post('/api/v1/orders', {
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        data: payload,
      }),
      request.post('/api/v1/orders', {
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        data: payload,
      }),
    ]);

    const bodyA = (await resA.json()) as { id?: string; error?: { code?: string } };
    const bodyB = (await resB.json()) as { id?: string; error?: { code?: string } };
    const results = [
      { status: resA.status(), body: bodyA },
      { status: resB.status(), body: bodyB },
    ];

    const winner = results.find((r) => r.status === 201);
    const loser = results.find((r) => r.status === 409);

    try {
      expect(winner, `Expected one 201, got ${JSON.stringify(results)}`).toBeTruthy();
      expect(loser, `Expected one 409, got ${JSON.stringify(results)}`).toBeTruthy();
      expect(loser?.body.error?.code).toBe('COUPON_QUOTA_EXHAUSTED');
    } finally {
      if (winner?.body.id) {
        const cancelRes = await cashierCtx.request.patch(
          `/api/v1/cashier/orders/${winner.body.id}/status`,
          {
            data: {
              order_status: 'CANCELLED',
              cancel_reason: 'Cleanup live FLASH10 concurrency test',
            },
          },
        );
        expect(cancelRes.status()).toBe(200);
      }
      await cashierCtx.close();
    }
  });

  test('@live parallel verify-payment on same order allows exactly one 200 and one 409 ALREADY_PAID', async ({
    browser,
  }) => {
    const cashierCtx = await browser.newContext();
    await loginCashierApi(cashierCtx.request);

    const walkInRes = await cashierCtx.request.post('/api/v1/cashier/orders/walk-in', {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: {
        table_code: 'COUNTER',
        customer_name: 'Double-Click Guard',
        payment_method: 'QR',
        coupon_code: null,
        items: [
          {
            product_id: CAPPUCCINO_PRODUCT_ID,
            option_ids: [CAPPUCCINO_HOT_OPTION_ID, CAPPUCCINO_REGULAR_OPTION_ID],
            quantity: 1,
            optional_request: null,
          },
        ],
      },
    });
    expect(walkInRes.status()).toBe(201);
    const order = (await walkInRes.json()) as { id: string };

    const verifyPayload = {
      availability_confirmed: true,
      confirmed_payment_method: 'QR',
      apply_cash_rounding: false,
      cash_received_idr: null,
      payment_reference: 'QRIS-CONC-TEST',
    };

    const [vA, vB] = await Promise.all([
      cashierCtx.request.post(`/api/v1/cashier/orders/${order.id}/verify-payment`, {
        data: verifyPayload,
      }),
      cashierCtx.request.post(`/api/v1/cashier/orders/${order.id}/verify-payment`, {
        data: verifyPayload,
      }),
    ]);

    const bodyA = (await vA.json()) as { invoice?: { receipt_lookup_code?: string }; error?: { code?: string } };
    const bodyB = (await vB.json()) as { invoice?: { receipt_lookup_code?: string }; error?: { code?: string } };
    const outcomes = [
      { status: vA.status(), body: bodyA },
      { status: vB.status(), body: bodyB },
    ];

    const winner = outcomes.find((o) => o.status === 200);
    const conflict = outcomes.find((o) => o.status === 409);

    expect(winner, `Expected one 200, got ${JSON.stringify(outcomes)}`).toBeTruthy();
    expect(conflict, `Expected one 409, got ${JSON.stringify(outcomes)}`).toBeTruthy();
    expect(conflict?.body.error?.code).toBe('ALREADY_PAID');
    expect(winner?.body.invoice?.receipt_lookup_code).toMatch(
      /^SGC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/,
    );

    await cashierCtx.close();
  });
});
