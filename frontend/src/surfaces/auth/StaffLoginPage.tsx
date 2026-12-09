import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  Smartphone,
  User,
} from 'lucide-react';
import type { StaffRole, StaffUserDto, TotpSetupPayload } from '@starsglu/contracts';
import { ApiClientError } from '../../shared/apiClient';
import { BrandMark, Button, ErrorBanner } from '../../shared/components';
import { getHomeRouteForRole } from './roleHome';
import { useAuth } from './useAuth';

interface LocationState {
  from?: string;
}

type LoginStep = 'PASSWORD' | 'TOTP_SETUP' | 'BACKUP_CODES' | 'TOTP_VERIFY';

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
  const { user, loading, login, verifyTotpSetup, verifyTotpLogin, completeAuthenticatedLogin } =
    useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const locationState = (location.state as LocationState | null) ?? null;
  const timeoutReason = new URLSearchParams(location.search).get('reason') === 'timeout';

  const [step, setStep] = useState<LoginStep>('PASSWORD');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [challengeUsername, setChallengeUsername] = useState('');
  const [challengeRole, setChallengeRole] = useState<StaffRole | null>(null);
  const [setupPayload, setSetupPayload] = useState<TotpSetupPayload | null>(null);

  const [totpCode, setTotpCode] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [secretCopied, setSecretCopied] = useState(false);

  const [enrolledUser, setEnrolledUser] = useState<StaffUserDto | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [backupCodesCopied, setBackupCodesCopied] = useState(false);
  const [backupSavedConfirmed, setBackupSavedConfirmed] = useState(false);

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
    if (!loading && user && step !== 'BACKUP_CODES') {
      navigate(resolvePostLoginDestination(user.role, locationState?.from), { replace: true });
    }
  }, [loading, user, step, navigate, locationState?.from]);

  const resetToPasswordStep = () => {
    setStep('PASSWORD');
    setChallengeToken(null);
    setSetupPayload(null);
    setTotpCode('');
    setUseBackupCode(false);
    setTotpInputError(null);
    setAuthError(null);
    setSecretCopied(false);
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
      setChallengeToken(challenge.challenge_token);
      setChallengeUsername(challenge.username);
      setChallengeRole(challenge.role);
      setTotpCode('');
      setTotpInputError(null);
      setUseBackupCode(false);

      if (challenge.status === 'TOTP_SETUP_REQUIRED') {
        setSetupPayload(challenge.setup);
        setStep('TOTP_SETUP');
      } else {
        setSetupPayload(null);
        setStep('TOTP_VERIFY');
      }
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

  const handleTotpSetupSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthError(null);
    const cleaned = totpCode.trim();
    if (!/^\d{6}$/.test(cleaned)) {
      setTotpInputError('Enter the 6-digit code shown in Google Authenticator.');
      return;
    }
    if (!challengeToken) {
      resetToPasswordStep();
      return;
    }

    setTotpInputError(null);
    setSubmitting(true);
    try {
      const result = await verifyTotpSetup(challengeToken, cleaned);
      setEnrolledUser(result.user);
      setBackupCodes(result.backup_codes);
      setBackupSavedConfirmed(false);
      setBackupCodesCopied(false);
      setStep('BACKUP_CODES');
    } catch (error) {
      if (error instanceof ApiClientError) {
        if (error.code === 'TOTP_CHALLENGE_EXPIRED' || error.code === 'TOTP_LOCKED') {
          setAuthError({
            tone: 'danger',
            title: error.code === 'TOTP_LOCKED' ? '2FA temporarily locked' : 'Challenge expired',
            message: error.message,
          });
        } else {
          setAuthError({
            tone: 'danger',
            title: 'Verification failed',
            message: error.message || 'Incorrect 6-digit Google Authenticator code.',
          });
        }
      } else {
        setAuthError({
          tone: 'danger',
          title: 'Verification failed',
          message: error instanceof Error ? error.message : 'Unable to verify 2FA setup.',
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

  const handleCopySecret = async () => {
    if (!setupPayload) return;
    try {
      await navigator.clipboard.writeText(setupPayload.manual_secret);
      setSecretCopied(true);
      window.setTimeout(() => setSecretCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleCopyBackupCodes = async () => {
    if (backupCodes.length === 0) return;
    try {
      await navigator.clipboard.writeText(backupCodes.join('\n'));
      setBackupCodesCopied(true);
      window.setTimeout(() => setBackupCodesCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleDownloadBackupCodes = () => {
    if (backupCodes.length === 0) return;
    const content = [
      'StarsGlu Cafe — Staff 2FA Backup Recovery Codes',
      `Account: @${challengeUsername} (${challengeRole ?? 'STAFF'})`,
      'Each code is single-use. Store offline in a secure place.',
      '',
      ...backupCodes.map((c, idx) => `${idx + 1}. ${c}`),
      '',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `starsglu-2fa-backup-codes-${challengeUsername || 'staff'}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleCompleteEnrollment = () => {
    if (!enrolledUser || !backupSavedConfirmed) return;
    completeAuthenticatedLogin(enrolledUser);
    navigate(resolvePostLoginDestination(enrolledUser.role, locationState?.from), {
      replace: true,
    });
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
              {timeoutReason && !authError ? (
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

          {step === 'TOTP_SETUP' && setupPayload ? (
            <form
              onSubmit={(e) => void handleTotpSetupSubmit(e)}
              noValidate
              data-testid="totp-setup-panel"
              className="p-6 space-y-4"
            >
              <div className="flex items-start gap-2.5">
                <Smartphone
                  className="w-5 h-5 text-accent-text shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div>
                  <h2 className="font-display text-lg font-semibold text-text-primary">
                    Google Authenticator Setup
                  </h2>
                  <p className="text-xs text-text-secondary mt-0.5">
                    Scan the QR code below in Google Authenticator for{' '}
                    <span className="font-mono font-semibold text-text-primary">
                      @{challengeUsername}
                    </span>{' '}
                    ({challengeRole}), then enter the 6-digit code to activate 2FA.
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

              <div className="rounded-md border border-border-subtle bg-surface-subtle/60 p-4 text-center space-y-3">
                <img
                  data-testid="totp-setup-qr"
                  src={setupPayload.qr_code_data_url}
                  alt="Google Authenticator QR Code"
                  className="w-44 h-44 mx-auto rounded-md border border-border-subtle bg-surface p-2"
                />
                <div className="text-left space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                    Manual Setup Key (Base32)
                  </p>
                  <div className="flex items-center justify-between gap-2 rounded-sm border border-border-strong bg-surface px-3 py-2">
                    <code
                      data-testid="totp-manual-secret"
                      className="font-mono text-xs font-semibold text-text-primary break-all tabular-nums"
                    >
                      {setupPayload.manual_secret}
                    </code>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleCopySecret()}
                      leftIcon={
                        secretCopied ? (
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        )
                      }
                    >
                      {secretCopied ? 'Copied' : 'Copy'}
                    </Button>
                  </div>
                </div>
              </div>

              <div>
                <label
                  htmlFor="totp-setup-code"
                  className="block text-sm font-semibold text-text-primary mb-1.5"
                >
                  6-digit Authenticator Code
                </label>
                <input
                  id="totp-setup-code"
                  data-testid="totp-setup-code-input"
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
                {totpInputError ? (
                  <p role="alert" className="mt-1 text-xs font-medium text-status-danger-text">
                    {totpInputError}
                  </p>
                ) : null}
              </div>

              <div className="space-y-2 pt-1">
                <Button
                  type="submit"
                  variant="highlight"
                  size="lg"
                  fullWidth
                  loading={submitting}
                >
                  {submitting ? 'Verifying...' : 'Verify & Enable 2FA'}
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

          {step === 'BACKUP_CODES' ? (
            <div data-testid="totp-backup-codes-panel" className="p-6 space-y-4">
              <div className="flex items-start gap-2.5">
                <ShieldCheck
                  className="w-5 h-5 text-status-success-text shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div>
                  <h2 className="font-display text-lg font-semibold text-text-primary">
                    Save Your Backup Recovery Codes
                  </h2>
                  <p className="text-xs text-text-secondary mt-0.5">
                    2FA is now active for{' '}
                    <span className="font-mono font-semibold text-text-primary">
                      @{challengeUsername}
                    </span>
                    . Each code below can be used once if you lose access to Google Authenticator.
                  </p>
                </div>
              </div>

              <div
                data-testid="totp-backup-codes-list"
                className="grid grid-cols-2 gap-2 rounded-md border border-border-subtle bg-surface-subtle/60 p-3"
              >
                {backupCodes.map((code) => (
                  <div
                    key={code}
                    className="rounded-sm bg-surface border border-border-subtle px-2.5 py-1.5 font-mono text-xs font-semibold text-center text-text-primary tabular-nums"
                  >
                    {code}
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleCopyBackupCodes()}
                  leftIcon={
                    backupCodesCopied ? (
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )
                  }
                >
                  {backupCodesCopied ? 'Copied All' : 'Copy Codes'}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleDownloadBackupCodes}
                  leftIcon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  Download (.txt)
                </Button>
              </div>

              <label
                htmlFor="totp-backup-saved"
                className="flex items-start gap-2.5 rounded-md border border-status-warning-border bg-status-warning-bg p-3 text-xs text-status-warning-text cursor-pointer"
              >
                <input
                  id="totp-backup-saved"
                  data-testid="totp-backup-saved-checkbox"
                  type="checkbox"
                  checked={backupSavedConfirmed}
                  onChange={(e) => setBackupSavedConfirmed(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-storm-green cursor-pointer"
                />
                <span className="font-semibold">I have saved my recovery codes</span>
              </label>

              <Button
                type="button"
                variant="highlight"
                size="lg"
                fullWidth
                disabled={!backupSavedConfirmed}
                onClick={handleCompleteEnrollment}
              >
                Continue to Workspace
              </Button>
            </div>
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

        <div className="mt-4 flex items-center justify-between text-xs px-1">
          <Link
            to="/menu"
            className="inline-flex items-center gap-1.5 font-semibold text-accent-text hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>Back to Customer Menu</span>
          </Link>
          <span className="text-text-muted">StarsGlu Cafe · Asia/Jakarta (WIB)</span>
        </div>
      </main>
    </div>
  );
}
