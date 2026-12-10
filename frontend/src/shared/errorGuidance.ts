export type ErrorTone = 'danger' | 'warning';

export interface ErrorGuidanceInput {
  error?: unknown;
  message?: string;
  code?: string;
  status?: number;
  title?: string;
  tone?: ErrorTone;
  steps?: readonly string[];
}

export interface ErrorGuidance {
  headline: string;
  explanation: string;
  steps: readonly string[];
  tone: ErrorTone;
  code?: string;
}

interface ExtractedErrorDetails {
  message: string;
  code?: string;
  status?: number;
}

interface GuidanceRule {
  match: (ctx: ExtractedErrorDetails) => boolean;
  headline: string | ((ctx: ExtractedErrorDetails) => string);
  explanation?: (ctx: ExtractedErrorDetails) => string;
  steps: readonly string[];
  defaultTone?: ErrorTone;
}

const RAW_NETWORK_MESSAGE_REGEX =
  /^(failed to fetch|load failed|networkerror|network request failed|the internet connection appears to be offline)/i;

function extractErrorDetails(input: ErrorGuidanceInput): ExtractedErrorDetails {
  let message = input.message?.trim() ?? '';
  let code = input.code;
  let status = input.status;

  if (input.error instanceof Error) {
    if (!message) message = input.error.message.trim();
    const errObj = input.error as Error & { code?: unknown; status?: unknown };
    if (!code && typeof errObj.code === 'string') code = errObj.code;
    if (status === undefined && typeof errObj.status === 'number') status = errObj.status;
  } else if (typeof input.error === 'string' && !message) {
    message = input.error.trim();
  }

  if (RAW_NETWORK_MESSAGE_REGEX.test(message)) {
    message = 'Unable to reach the StarsGlu Cafe server right now.';
    if (!code) code = 'NETWORK_ERROR';
  }

  return { message, code, status };
}

const GUIDANCE_RULES: readonly GuidanceRule[] = [
  {
    match: ({ code, status, message }) =>
      code === 'NETWORK_ERROR' ||
      (status !== undefined && status >= 502) ||
      /failed to fetch|networkerror|econnrefused|timed out|unable to reach/i.test(message),
    headline: 'Connection interrupted',
    explanation: ({ message }) =>
      message || 'Unable to reach the StarsGlu Cafe server right now.',
    steps: [
      'Check your Wi-Fi or local network connection.',
      'Wait a few seconds and click Retry to reload fresh data.',
      'If this persists on a counter tablet, notify the Cafe Admin.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'TOTP_LOCKED' || /2fa temporarily locked|totp.*locked/i.test(message),
    headline: '2FA verification temporarily paused',
    defaultTone: 'warning',
    steps: [
      'Wait for the cooldown timer before entering another 6-digit code.',
      'Or switch to one of your unused backup recovery codes.',
      'Ask an Admin to reset 2FA if you no longer have your authenticator device.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'TOTP_CHALLENGE_EXPIRED' || /challenge expired/i.test(message),
    headline: '2FA prompt expired',
    steps: [
      'Return to the sign-in form and enter your username and password again.',
      'Submit the 6-digit Google Authenticator code promptly after signing in.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'INVALID_BACKUP_CODE' || /backup recovery code/i.test(message),
    headline: 'Backup recovery code not valid',
    steps: [
      'Enter a different unused backup code from your saved recovery list.',
      'Each backup code works only once—or switch back to Google Authenticator.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'INVALID_TOTP_CODE' ||
      code === 'TOTP_REQUIRED' ||
      /google authenticator/i.test(message),
    headline: 'Authenticator code not accepted',
    steps: [
      'Make sure your phone clock is set to automatic network time.',
      'Wait for the next 6-digit code in Google Authenticator and enter all 6 digits.',
      'Or switch to a saved backup recovery code.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'EMAIL_NOT_VERIFIED' ||
      /email.*not verified|email otp verification pending/i.test(message),
    headline: 'Email verification required',
    defaultTone: 'warning',
    steps: [
      'Ask a Cafe Admin to open Staff Management and complete your 6-digit email verification.',
      'Check the staff inbox for the verification code before signing in.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'ACCOUNT_DEACTIVATED' || /deactivated/i.test(message),
    headline: 'Staff account deactivated',
    steps: [
      'Contact a Cafe Admin or Developer to confirm your account status.',
      'Sign in using an active staff account if you are operating another terminal.',
    ],
  },
  {
    match: ({ code, status, message }) =>
      code === 'SESSION_IDLE_TIMEOUT' ||
      status === 401 ||
      /session.*timed out|inactivity/i.test(message),
    headline: 'Session timed out',
    defaultTone: 'warning',
    steps: [
      'Sign in again with your staff username and password.',
      'Re-submit any unsaved changes once your session is restored.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'AUTH_RATE_LIMITED' || /too many.*login|too many.*sign-in/i.test(message),
    headline: 'Too many sign-in attempts',
    defaultTone: 'warning',
    steps: [
      'Wait a minute before trying to sign in again.',
      'Confirm your username and password, or ask an Admin to reset your password.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'INVALID_CREDENTIALS' || /invalid username or password/i.test(message),
    headline: 'Sign-in details did not match',
    steps: [
      'Check that Caps Lock is off and verify your username or email address.',
      'Re-enter your password or ask a Cafe Admin to reset it.',
    ],
  },
  {
    match: ({ code, status }) => code === 'FORBIDDEN' || status === 403,
    headline: 'Access restricted for your role',
    steps: [
      'Verify you are signed in with the right staff role for this page.',
      'Return to your assigned Cashier POS or Admin workspace.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'INVALID_OTP' || /6-digit verification code/i.test(message),
    headline: 'Verification code did not match',
    steps: [
      'Check the latest email in the staff inbox and enter all 6 digits.',
      'Wait for the cooldown timer and click Resend OTP if the code expired.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'LOOKUP_RATE_LIMITED' ||
      /too many.*lookup|cooldown|too many.*requests/i.test(message),
    headline: 'Lookup cooldown active',
    defaultTone: 'warning',
    steps: [
      'Wait a few minutes before checking another order code.',
      'Show your order slip to the Cashier counter for an immediate status check.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'ORDER_NOT_FOUND' || /order id not found/i.test(message),
    headline: 'Order ID not found',
    steps: [
      'Double-check the 6-character SGC- code printed on your order slip.',
      'Codes never use 0, O, 1, or I—check for similar characters.',
      'Ask the Cashier counter if your unpaid order expired after 30 minutes.',
    ],
  },
  {
    match: ({ code, status, message }) =>
      code === 'MAX_UNPAID_ORDERS' ||
      /active unpaid|unpaid order limit/i.test(message) ||
      status === 429,
    headline: 'Active unpaid order limit reached',
    defaultTone: 'warning',
    steps: [
      'Pay for an existing counter order slip before placing another order.',
      'Or ask the Cashier to cancel an unpaid order you no longer need.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'ORDER_IMMUTABLE' || /immutable|already paid/i.test(message),
    headline: 'Paid order is locked',
    steps: [
      'Paid orders cannot be modified once an invoice is issued.',
      'Create a separate order for any additional items.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'PAYMENT_REQUIRED' || /payment.*required|verify payment/i.test(message),
    headline: 'Payment confirmation required first',
    steps: [
      'Confirm Cash or QRIS payment in the receipt panel first.',
      'Once marked Paid, move the order into preparation.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'EMPTY_ORDER_ITEMS' || /at least one item|empty order/i.test(message),
    headline: 'Order requires at least one item',
    steps: [
      'Keep at least 1 item in the order.',
      'Use Cancel Unpaid Order if the customer no longer wants the order.',
    ],
  },
  {
    match: ({ code, message }) =>
      code === 'ITEM_SOLD_OUT' || /sold out|out of stock|unavailable/i.test(message),
    headline: 'Some items are currently sold out',
    steps: [
      'Remove or replace sold-out items before submitting.',
      'Refresh the menu or catalog to see current stock availability.',
    ],
  },
  {
    match: ({ code, message }) =>
      Boolean(code?.startsWith('COUPON_')) || /coupon/i.test(message),
    headline: ({ message }) =>
      /detached/i.test(message)
        ? 'Coupon detached after order update'
        : 'Coupon could not be applied',
    defaultTone: 'warning',
    steps: [
      'Check the coupon code spelling, validity dates, and remaining quota.',
      'Verify the order subtotal still meets the coupon minimum spend.',
      'Continue without the coupon or select another eligible promotion.',
    ],
  },
  {
    match: ({ code }) => code === 'CANNOT_SELF_DEACTIVATE',
    headline: 'Cannot deactivate your own account',
    steps: [
      'Ask another Cafe Admin or Developer to update this account if needed.',
    ],
  },
  {
    match: ({ status, message }) =>
      status === 409 || /already exists|duplicate|conflict/i.test(message),
    headline: 'Duplicate record found',
    steps: [
      'Enter a unique username, email, code, or table label not already in use.',
      'Refresh the table to inspect existing records.',
    ],
  },
  {
    match: ({ status, message }) =>
      status === 400 ||
      /must be|required|do not match|invalid|enter a valid|please choose|please enter|please select|cannot exceed/i.test(
        message,
      ),
    headline: 'Please check the entered details',
    steps: [
      'Review the highlighted fields and verify the required format.',
      'Correct any missing or mismatched values and try again.',
    ],
  },
];

/** Converts raw API, network, validation, auth/2FA, coupon, or order errors into recovery guidance. */
export function resolveErrorGuidance(input: ErrorGuidanceInput): ErrorGuidance {
  const ctx = extractErrorDetails(input);
  const matched = GUIDANCE_RULES.find((rule) => rule.match(ctx));

  if (matched) {
    const headline =
      input.title?.trim() ||
      (typeof matched.headline === 'function' ? matched.headline(ctx) : matched.headline);
    const explanation = matched.explanation
      ? matched.explanation(ctx)
      : ctx.message || headline;
    return {
      headline,
      explanation,
      steps: input.steps ?? matched.steps,
      tone: input.tone ?? matched.defaultTone ?? 'danger',
      code: ctx.code,
    };
  }

  const headline = input.title?.trim() || 'Something went wrong';
  const explanation =
    ctx.message || 'An unexpected issue prevented this action from completing.';
  return {
    headline,
    explanation,
    steps: input.steps ?? [
      'Review your current inputs or selection.',
      'Click Retry or reload the page to fetch fresh data.',
    ],
    tone: input.tone ?? 'danger',
    code: ctx.code,
  };
}
