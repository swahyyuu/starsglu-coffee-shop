import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, Lock, User } from 'lucide-react';
import type { StaffRole } from '@starsglu/contracts';
import { ApiClientError } from '../../shared/apiClient';
import { BrandMark, Button, ErrorBanner } from '../../shared/components';
import { useAuth } from './authContext';

interface LocationState {
  from?: string;
}

function getDefaultRouteForRole(role: StaffRole): string {
  return role === 'CASHIER' ? '/cashier/orders' : '/admin/dashboard';
}

function resolvePostLoginDestination(role: StaffRole, requestedFrom?: string): string {
  if (!requestedFrom || requestedFrom === '/login') {
    return getDefaultRouteForRole(role);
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
  const { user, loading, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const locationState = (location.state as LocationState | null) ?? null;
  const timeoutReason = new URLSearchParams(location.search).get('reason') === 'timeout';

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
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

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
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
      const signedInUser = await login(trimmedUsername, password);
      navigate(resolvePostLoginDestination(signedInUser.role, locationState?.from), {
        replace: true,
      });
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

  return (
    <div className="min-h-screen bg-canvas flex flex-col justify-center items-center px-4 py-8">
      <main className="w-full max-w-[440px]">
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

          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="p-6 space-y-4">
            {timeoutReason && !authError ? (
              <div data-testid="session-timeout-banner">
                <ErrorBanner
                  tone="warning"
                  title="Session timed out"
                  message="You were signed out after 15 minutes of inactivity. Please sign in again."
                />
              </div>
            ) : null}

            {authError ? (
              <ErrorBanner
                tone={authError.tone}
                title={authError.title}
                message={authError.message}
              />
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
              <Button
                type="submit"
                variant="primary"
                size="lg"
                fullWidth
                loading={submitting}
              >
                {submitting ? 'Signing In...' : 'Sign In'}
              </Button>
            </div>
          </form>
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
