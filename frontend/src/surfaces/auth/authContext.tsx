import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type {
  LoginChallengeResponse,
  StaffUserDto,
  TotpSetupVerifyResponse,
} from '@starsglu/contracts';
import {
  ApiClientError,
  apiFetch,
  setSessionIdleTimeoutHandler,
} from '../../shared/apiClient';
import { Button, Modal } from '../../shared/components';
import {
  AuthContext,
  clearLoginNotice,
  type AuthContextValue,
  writeLoginNotice,
} from './useAuth';

function parsePositiveSeconds(raw: unknown, fallback: number): number {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

const DEFAULT_CASHIER_IDLE_TIMEOUT_SECONDS = 3_600;
const DEFAULT_ADMIN_IDLE_TIMEOUT_SECONDS = 900;

function resolveIdleTimeoutSeconds(user: StaffUserDto | null): number {
  const envOverride = import.meta.env.VITE_STAFF_IDLE_TIMEOUT_SECONDS;
  if (envOverride) {
    return parsePositiveSeconds(envOverride, DEFAULT_ADMIN_IDLE_TIMEOUT_SECONDS);
  }
  if (user?.idle_timeout_seconds && user.idle_timeout_seconds > 0) {
    return user.idle_timeout_seconds;
  }
  return user?.role === 'CASHIER'
    ? DEFAULT_CASHIER_IDLE_TIMEOUT_SECONDS
    : DEFAULT_ADMIN_IDLE_TIMEOUT_SECONDS;
}

function isStaffPortalPath(pathname: string): boolean {
  return (
    pathname === '/login' ||
    pathname === '/cashier' ||
    pathname.startsWith('/cashier/') ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/')
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const staffPortal = isStaffPortalPath(location.pathname);

  const [user, setUser] = useState<StaffUserDto | null>(null);
  const [hasCheckedSession, setHasCheckedSession] = useState<boolean>(false);
  const [checking, setChecking] = useState<boolean>(false);
  const [loggedOutExplicitly, setLoggedOutExplicitly] = useState<boolean>(false);
  const [timedOutReason, setTimedOutReason] = useState<boolean>(false);
  const [idleWarningOpen, setIdleWarningOpen] = useState<boolean>(false);
  const [idleSecondsRemaining, setIdleSecondsRemaining] = useState<number>(60);
  const [stayingSignedIn, setStayingSignedIn] = useState<boolean>(false);

  const idleTimeoutSeconds = resolveIdleTimeoutSeconds(user);
  const idleWarningSeconds = Math.min(
    parsePositiveSeconds(import.meta.env.VITE_STAFF_IDLE_WARNING_SECONDS, 60),
    Math.max(1, idleTimeoutSeconds - 1),
  );
  const idleTimeoutMs = idleTimeoutSeconds * 1000;
  const idleWarningMs = idleWarningSeconds * 1000;
  const idleWarnAtMs = Math.max(0, idleTimeoutMs - idleWarningMs);
  const idleTimeoutMinutes = Math.max(1, Math.round(idleTimeoutSeconds / 60));

  const inFlightRef = useRef<Promise<void> | null>(null);
  const lastActivityAtRef = useRef<number>(Date.now());
  const lastThrottleAtRef = useRef<number>(0);
  const idleWarningOpenRef = useRef<boolean>(false);
  const timingOutRef = useRef<boolean>(false);

  useEffect(() => {
    idleWarningOpenRef.current = idleWarningOpen;
  }, [idleWarningOpen]);

  const handleIdleTimeoutLogout = useCallback(async () => {
    if (timingOutRef.current) return;
    timingOutRef.current = true;
    writeLoginNotice('timeout');
    setIdleWarningOpen(false);
    setTimedOutReason(true);
    setLoggedOutExplicitly(true);
    setUser(null);
    setHasCheckedSession(true);
    try {
      await apiFetch<void>('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // Session may already be expired on backend
    } finally {
      timingOutRef.current = false;
      navigate('/login', { replace: true });
    }
  }, [navigate]);

  useEffect(() => {
    setSessionIdleTimeoutHandler(() => {
      if (timingOutRef.current) return;
      writeLoginNotice('timeout');
      setIdleWarningOpen(false);
      setTimedOutReason(true);
      setLoggedOutExplicitly(true);
      setUser(null);
      setHasCheckedSession(true);
      navigate('/login', { replace: true });
    });
    return () => setSessionIdleTimeoutHandler(null);
  }, [navigate]);

  const refresh = useCallback(async () => {
    if (inFlightRef.current) {
      await inFlightRef.current;
      return;
    }

    const run = (async () => {
      setChecking(true);
      try {
        const profile = await apiFetch<StaffUserDto>('/api/v1/auth/me');
        setUser(profile);
        setTimedOutReason(false);
        lastActivityAtRef.current = Date.now();
      } catch (error) {
        if (error instanceof ApiClientError && error.code === 'SESSION_IDLE_TIMEOUT') {
          writeLoginNotice('timeout');
          setTimedOutReason(true);
        }
        setUser(null);
      } finally {
        setHasCheckedSession(true);
        setChecking(false);
        inFlightRef.current = null;
      }
    })();

    inFlightRef.current = run;
    await run;
  }, []);

  useEffect(() => {
    if (staffPortal && !hasCheckedSession) {
      void refresh();
    }
  }, [staffPortal, hasCheckedSession, refresh]);

  const applyAuthenticatedProfile = useCallback((profile: StaffUserDto) => {
    lastActivityAtRef.current = Date.now();
    lastThrottleAtRef.current = Date.now();
    setIdleWarningOpen(false);
    setIdleSecondsRemaining(
      Math.min(
        parsePositiveSeconds(import.meta.env.VITE_STAFF_IDLE_WARNING_SECONDS, 60),
        Math.max(1, resolveIdleTimeoutSeconds(profile) - 1),
      ),
    );
    setTimedOutReason(false);
    setLoggedOutExplicitly(false);
    clearLoginNotice();
    setUser(profile);
    setHasCheckedSession(true);
  }, []);

  const login = useCallback(
    async (username: string, password: string): Promise<LoginChallengeResponse> => {
      return apiFetch<LoginChallengeResponse>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
    },
    [],
  );

  const verifyTotpSetup = useCallback(
    async (challengeToken: string, totpCode: string): Promise<TotpSetupVerifyResponse> => {
      return apiFetch<TotpSetupVerifyResponse>('/api/v1/auth/totp/setup-verify', {
        method: 'POST',
        body: JSON.stringify({ challenge_token: challengeToken, totp_code: totpCode }),
      });
    },
    [],
  );

  const verifyTotpLogin = useCallback(
    async (
      challengeToken: string,
      code: string,
      useBackupCode: boolean = false,
    ): Promise<StaffUserDto> => {
      const profile = await apiFetch<StaffUserDto>('/api/v1/auth/totp/verify', {
        method: 'POST',
        body: JSON.stringify({
          challenge_token: challengeToken,
          code,
          use_backup_code: useBackupCode,
        }),
      });
      applyAuthenticatedProfile(profile);
      return profile;
    },
    [applyAuthenticatedProfile],
  );

  const completeAuthenticatedLogin = useCallback(
    (profile: StaffUserDto) => {
      applyAuthenticatedProfile(profile);
    },
    [applyAuthenticatedProfile],
  );

  const logout = useCallback(async () => {
    setIdleWarningOpen(false);
    setTimedOutReason(false);
    clearLoginNotice();
    try {
      await apiFetch<void>('/api/v1/auth/logout', { method: 'POST' });
    } finally {
      setLoggedOutExplicitly(true);
      setUser(null);
      setHasCheckedSession(true);
    }
  }, []);

  const staySignedIn = useCallback(async () => {
    setStayingSignedIn(true);
    try {
      const profile = await apiFetch<StaffUserDto>('/api/v1/auth/me');
      setUser(profile);
      lastActivityAtRef.current = Date.now();
      lastThrottleAtRef.current = Date.now();
      setIdleWarningOpen(false);
      setIdleSecondsRemaining(idleWarningSeconds);
    } catch {
      // 401 SESSION_IDLE_TIMEOUT handler redirects cleanly if already expired
    } finally {
      setStayingSignedIn(false);
    }
  }, [idleWarningSeconds]);

  // Role-aware sliding idle timer (60m CASHIER, 15m ADMIN/DEVELOPER; warning at T - 60s)
  useEffect(() => {
    if (!user) {
      setIdleWarningOpen(false);
      return;
    }

    lastActivityAtRef.current = Date.now();
    lastThrottleAtRef.current = Date.now();
    const throttleMs = Math.min(1000, Math.max(100, Math.floor(idleTimeoutMs / 4)));

    const onActivity = () => {
      if (idleWarningOpenRef.current) return;
      const now = Date.now();
      if (now - lastThrottleAtRef.current < throttleMs) return;
      lastThrottleAtRef.current = now;
      lastActivityAtRef.current = now;
    };

    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'keydown',
      'pointerdown',
      'touchstart',
      'scroll',
    ];
    for (const evt of events) {
      window.addEventListener(evt, onActivity, { passive: true });
    }

    const tickIntervalMs = idleTimeoutMs <= 15_000 ? 200 : 1000;
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - lastActivityAtRef.current;
      if (elapsed >= idleTimeoutMs) {
        void handleIdleTimeoutLogout();
        return;
      }
      if (elapsed >= idleWarnAtMs) {
        const remainingSec = Math.max(1, Math.ceil((idleTimeoutMs - elapsed) / 1000));
        setIdleSecondsRemaining(remainingSec);
        if (!idleWarningOpenRef.current) {
          setIdleWarningOpen(true);
        }
      }
    }, tickIntervalMs);

    return () => {
      window.clearInterval(timer);
      for (const evt of events) {
        window.removeEventListener(evt, onActivity);
      }
    };
  }, [user, idleTimeoutMs, idleWarnAtMs, handleIdleTimeoutLogout]);

  const loading = staffPortal ? checking || !hasCheckedSession : false;

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      loggedOutExplicitly,
      timedOutReason,
      login,
      verifyTotpSetup,
      verifyTotpLogin,
      completeAuthenticatedLogin,
      logout,
      refresh,
      staySignedIn,
    }),
    [
      user,
      loading,
      loggedOutExplicitly,
      timedOutReason,
      login,
      verifyTotpSetup,
      verifyTotpLogin,
      completeAuthenticatedLogin,
      logout,
      refresh,
      staySignedIn,
    ],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      <Modal
        open={Boolean(user) && idleWarningOpen}
        onClose={() => void staySignedIn()}
        title="Session Expiring Soon"
        description="Your staff session has been inactive and will sign out automatically."
        maxWidthClass="max-w-[420px]"
        footer={
          <>
            <Button variant="secondary" onClick={() => void logout()} disabled={stayingSignedIn}>
              Logout
            </Button>
            <Button
              variant="highlight"
              loading={stayingSignedIn}
              onClick={() => void staySignedIn()}
            >
              Stay Signed In
            </Button>
          </>
        }
      >
        <div data-testid="idle-timeout-modal" className="space-y-3 text-sm text-text-secondary">
          <p>
            For counter and back-office security, inactive staff sessions expire automatically after{' '}
            {idleTimeoutMinutes} minutes.
          </p>
          <div className="rounded-md bg-status-warning-bg border border-status-warning-border px-4 py-3 text-status-warning-text flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide">Time remaining</span>
            <span
              role="timer"
              aria-live="polite"
              data-testid="idle-timeout-countdown"
              className="font-mono text-lg font-bold tabular-nums"
            >
              {idleSecondsRemaining}s
            </span>
          </div>
        </div>
      </Modal>
    </AuthContext.Provider>
  );
}
