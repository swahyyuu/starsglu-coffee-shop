import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  User,
} from 'lucide-react';
import type { StaffRole } from '@starsglu/contracts';
import { ApiClientError } from '../../shared/apiClient';
import { BrandMark, Button, ErrorBanner } from '../../shared/components';
import { getHomeRouteForRole } from './roleHome';
import { consumeLoginNotice, useAuth } from './useAuth';

interface LocationState {
  from?: string;
}

type LoginStep = 'PASSWORD' | 'TOTP_VERIFY';

function resolvePostLoginDestination(role: StaffRole, requestedFrom?: string): string {
  if (!requestedFrom || requestedFrom === '/login') {
    return getHomeRouteForRole(role);
  }
  if (role === 'CASHIER' && requestedFrom.startsWith('/admin')) {
    return '/cashier/orders';
  }
  if (role === 'ADMIN' && requestedFrom.startsWith('/cashier')) {
    return '/admin/dashboard';
  }
  return requestedFrom;
}

export function StaffLoginPage() {
  const { user, loading, login, verifyTotpLogin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const locationState = (location.state as LocationState | null) ?? null;
  const [timeoutNotice, setTimeoutNotice] = useState(false);

  useEffect(() => {
    if (consumeLoginNotice() === 'timeout') {
      setTimeoutNotice(true);
    }
  }, []);

  const [step, setStep] = useState<LoginStep>('PASSWORD');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [challengeUsername, setChallengeUsername] = useState('');
  const [challengeRole, setChallengeRole] = useState<StaffRole | null>(null);

  const [totpCode, setTotpCode] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);

  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [totpInputError, setTotpInputError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<{
    tone: 'danger' | 'warning';
    title: string;
    message: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!loading && user) {
      navigate(resolvePostLoginDestination(user.role, locationState?.from), { replace: true });
    }
  }, [loading, user, navigate, locationState?.from]);

  const resetToPasswordStep = () => {
    setStep('PASSWORD');
    setChallengeToken(null);
    setTotpCode('');
    setUseBackupCode(false);
    setTotpInputError(null);
    setAuthError(null);
  };

  const handlePasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthError(null);

    const trimmedUsername = username.trim();
    let hasError = false;

    if (!trimmedUsername) {
      setUsernameError('Please enter your staff username or email.');
      hasError = true;
    } else {
      setUsernameError(null);
    }

    if (!password) {
      setPasswordError('Please enter your password.');
      hasError = true;
    } else {
      setPasswordError(null);
    }

    if (hasError) return;

    setSubmitting(true);
    try {
      const challenge = await login(trimmedUsername, password);
      if (challenge.status === 'AUTHENTICATED') {
        navigate(resolvePostLoginDestination(challenge.user.role, locationState?.from), {
          replace: true,
        });
        return;
      }

      setChallengeToken(challenge.challenge_token);
      setChallengeUsername(challenge.username);
      setChallengeRole(challenge.role);
      setTotpCode('');
      setTotpInputError(null);
      setUseBackupCode(false);
      setStep('TOTP_VERIFY');
    } catch (error) {
      if (error instanceof ApiClientError) {
        if (error.code === 'EMAIL_NOT_VERIFIED') {
          setAuthError({
            tone: 'warning',
            title: 'Email OTP verification pending',
            message:
              'Your account has not completed Email OTP verification yet. Ask your Cafe Admin to verify your 6-digit OTP code.',
          });
        } else if (error.code === 'ACCOUNT_DEACTIVATED') {
          setAuthError({
            tone: 'danger',
            title: 'Account deactivated',
            message: 'This staff account has been deactivated. Contact your Cafe Admin.',
          });
        } else {
          setAuthError({
            tone: 'danger',
            title: 'Sign-in failed',
            message: error.message || 'Invalid username or password.',
          });
        }
      } else {
        setAuthError({
          tone: 'danger',
          title: 'Sign-in failed',
          message:
            error instanceof Error ? error.message : 'Unable to reach authentication service.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleTotpVerifySubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthError(null);
    const cleaned = totpCode.trim();
    if (!useBackupCode && !/^\d{6}$/.test(cleaned)) {
      setTotpInputError('Enter the 6-digit code shown in Google Authenticator.');
      return;
    }
    if (useBackupCode && cleaned.length < 6) {
      setTotpInputError('Enter one of your single-use backup recovery codes.');
      return;
    }
    if (!challengeToken) {
      resetToPasswordStep();
      return;
    }

    setTotpInputError(null);
    setSubmitting(true);
    try {
      const signedInUser = await verifyTotpLogin(challengeToken, cleaned, useBackupCode);
      navigate(resolvePostLoginDestination(signedInUser.role, locationState?.from), {
        replace: true,
      });
    } catch (error) {
      if (error instanceof ApiClientError) {
        setAuthError({
          tone: 'danger',
          title:
            error.code === 'TOTP_LOCKED'
              ? '2FA temporarily locked'
              : error.code === 'TOTP_CHALLENGE_EXPIRED'
                ? 'Challenge expired'
                : '2FA verification failed',
          message: error.message || 'Invalid verification code.',
        });
      } else {
        setAuthError({
          tone: 'danger',
          title: '2FA verification failed',
          message: error instanceof Error ? error.message : 'Unable to verify 2FA code.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas flex flex-col justify-center items-center px-4 py-8">
      <main className="w-full max-w-[460px]">
        <div className="rounded-lg bg-surface border border-border-subtle shadow-[var(--shadow-modal)] overflow-hidden">
          <div className="bg-storm-green text-text-inverse px-6 py-5">
            <div className="flex items-center gap-3">
              <BrandMark size={36} />
              <div>
                <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-text-inverse">
                  StarsGlu Staff Login
                </h1>
                <p className="mt-0.5 text-xs sm:text-sm text-storm-green-200">
                  Cashier POS &amp; Admin Back-Office Portal
                </p>
              </div>
            </div>
          </div>

          {step === 'PASSWORD' ? (
            <form onSubmit={(e) => void handlePasswordSubmit(e)} noValidate className="p-6 space-y-4">
              {timeoutNotice && !authError ? (
                <div data-testid="session-timeout-banner">
                  <ErrorBanner
                    tone="warning"
                    title="Session timed out"
                    message="You were signed out due to inactivity. Please sign in again."
                  />
                </div>
              ) : null}

              {authError ? (
                <div data-testid="auth-error-banner">
                  <ErrorBanner
                    tone={authError.tone}
                    title={authError.title}
                    message={authError.message}
                  />
                </div>
              ) : null}

              <div>
                <label
                  htmlFor="staff-username"
                  className="block text-sm font-semibold text-text-primary mb-1.5"
                >
                  Username or Email
                </label>
                <div className="relative">
                  <User
                    className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <input
                    id="staff-username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      if (usernameError) setUsernameError(null);
                    }}
                    placeholder="cashier or admin@starsglu.id"
                    aria-invalid={Boolean(usernameError)}
                    aria-describedby={usernameError ? 'staff-username-error' : undefined}
                    className={[
                      'w-full h-11 rounded-sm bg-surface pl-9 pr-3 text-sm text-text-primary placeholder:text-text-muted border',
                      usernameError ? 'border-status-danger-text' : 'border-border-strong',
                    ].join(' ')}
                  />
                </div>
                {usernameError ? (
                  <p
                    id="staff-username-error"
                    className="mt-1 text-xs font-medium text-status-danger-text"
                  >
                    {usernameError}
                  </p>
                ) : null}
              </div>

              <div>
                <label
                  htmlFor="staff-password"
                  className="block text-sm font-semibold text-text-primary mb-1.5"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock
                    className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <input
                    id="staff-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (passwordError) setPasswordError(null);
                    }}
                    placeholder="Enter your password"
                    aria-invalid={Boolean(passwordError)}
                    aria-describedby={passwordError ? 'staff-password-error' : undefined}
                    className={[
                      'w-full h-11 rounded-sm bg-surface pl-9 pr-11 text-sm text-text-primary placeholder:text-text-muted border',
                      passwordError ? 'border-status-danger-text' : 'border-border-strong',
                    ].join(' ')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-sm inline-flex items-center justify-center text-text-secondary hover:bg-surface-subtle hover:text-text-primary cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </button>
                </div>
                {passwordError ? (
                  <p
                    id="staff-password-error"
                    className="mt-1 text-xs font-medium text-status-danger-text"
                  >
                    {passwordError}
                  </p>
                ) : null}
              </div>

              <div className="pt-1">
                <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
                  {submitting ? 'Signing In...' : 'Sign In'}
                </Button>
              </div>
            </form>
          ) : null}

          {step === 'TOTP_VERIFY' ? (
            <form
              onSubmit={(e) => void handleTotpVerifySubmit(e)}
              noValidate
              data-testid="totp-verify-panel"
              className="p-6 space-y-4"
            >
              <div className="flex items-start gap-2.5">
                <KeyRound
                  className="w-5 h-5 text-accent-text shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div>
                  <h2 className="font-display text-lg font-semibold text-text-primary">
                    Two-Factor Authentication
                  </h2>
                  <p className="text-xs text-text-secondary mt-0.5">
                    {useBackupCode
                      ? `Enter one of your single-use backup recovery codes for @${challengeUsername}.`
                      : `Enter the 6-digit Google Authenticator code for @${challengeUsername} (${challengeRole}).`}
                  </p>
                </div>
              </div>

              {authError ? (
                <div data-testid="auth-error-banner">
                  <ErrorBanner
                    tone={authError.tone}
                    title={authError.title}
                    message={authError.message}
                  />
                </div>
              ) : null}

              {!useBackupCode ? (
                <div>
                  <label
                    htmlFor="totp-verify-code"
                    className="block text-sm font-semibold text-text-primary mb-1.5"
                  >
                    6-digit Google Authenticator Code
                  </label>
                  <input
                    id="totp-verify-code"
                    data-testid="totp-verify-code-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => {
                      setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                      if (totpInputError) setTotpInputError(null);
                    }}
                    placeholder="000000"
                    aria-invalid={Boolean(totpInputError)}
                    className="w-full h-11 rounded-sm bg-surface px-3 font-mono text-base tracking-[0.25em] text-center text-text-primary border border-border-strong tabular-nums"
                  />
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="totp-backup-code"
                    className="block text-sm font-semibold text-text-primary mb-1.5"
                  >
                    Backup Recovery Code
                  </label>
                  <input
                    id="totp-backup-code"
                    data-testid="totp-backup-code-input"
                    type="text"
                    autoComplete="off"
                    value={totpCode}
                    onChange={(e) => {
                      setTotpCode(e.target.value.toUpperCase());
                      if (totpInputError) setTotpInputError(null);
                    }}
                    placeholder="XXXX-XXXX"
                    aria-invalid={Boolean(totpInputError)}
                    className="w-full h-11 rounded-sm bg-surface px-3 font-mono text-base tracking-[0.15em] text-center text-text-primary border border-border-strong tabular-nums"
                  />
                </div>
              )}

              {totpInputError ? (
                <p role="alert" className="text-xs font-medium text-status-danger-text">
                  {totpInputError}
                </p>
              ) : null}

              <div className="flex justify-end">
                <button
                  type="button"
                  data-testid="totp-toggle-backup-mode"
                  onClick={() => {
                    setUseBackupCode((prev) => !prev);
                    setTotpCode('');
                    setTotpInputError(null);
                    setAuthError(null);
                  }}
                  className="text-xs font-semibold text-accent-text hover:underline cursor-pointer"
                >
                  {useBackupCode ? 'Use Google Authenticator code' : 'Use backup recovery code'}
                </button>
              </div>

              <div className="space-y-2 pt-1">
                <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
                  {submitting ? 'Verifying...' : 'Verify & Sign In'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  fullWidth
                  onClick={resetToPasswordStep}
                >
                  Back to Sign In
                </Button>
              </div>
            </form>
          ) : null}
        </div>

        <div className="mt-4 flex items-center justify-end text-xs px-1">
          <span className="text-text-muted">StarsGlu Cafe · Asia/Jakarta (WIB)</span>
        </div>
      </main>
    </div>
  );
}
