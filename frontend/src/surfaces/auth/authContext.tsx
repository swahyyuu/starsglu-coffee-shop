import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { StaffUserDto } from '@starsglu/contracts';
import {
  ApiClientError,
  apiFetch,
  setSessionIdleTimeoutHandler,
} from '../../shared/apiClient';
import { Button, Modal } from '../../shared/components';

export interface AuthContextValue {
  user: StaffUserDto | null;
  loading: boolean;
  loggedOutExplicitly: boolean;
  timedOutReason: boolean;
  login: (username: string, password: string) => Promise<StaffUserDto>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  staySignedIn: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function parsePositiveSeconds(raw: unknown, fallback: number): number {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

const IDLE_TIMEOUT_SECONDS = parsePositiveSeconds(
  import.meta.env.VITE_STAFF_IDLE_TIMEOUT_SECONDS,
  900,
);
const IDLE_WARNING_SECONDS = Math.min(
  parsePositiveSeconds(import.meta.env.VITE_STAFF_IDLE_WARNING_SECONDS, 60),
  Math.max(1, IDLE_TIMEOUT_SECONDS - 1),
);
const IDLE_TIMEOUT_MS = IDLE_TIMEOUT_SECONDS * 1000;
const IDLE_WARNING_MS = IDLE_WARNING_SECONDS * 1000;
const IDLE_WARN_AT_MS = Math.max(0, IDLE_TIMEOUT_MS - IDLE_WARNING_MS);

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
  const [idleSecondsRemaining, setIdleSecondsRemaining] = useState<number>(IDLE_WARNING_SECONDS);
  const [stayingSignedIn, setStayingSignedIn] = useState<boolean>(false);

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
      navigate('/login?reason=timeout', { replace: true });
    }
  }, [navigate]);

  useEffect(() => {
    setSessionIdleTimeoutHandler(() => {
      if (timingOutRef.current) return;
      setIdleWarningOpen(false);
      setTimedOutReason(true);
      setLoggedOutExplicitly(true);
      setUser(null);
      setHasCheckedSession(true);
      navigate('/login?reason=timeout', { replace: true });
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

  const login = useCallback(async (username: string, password: string): Promise<StaffUserDto> => {
    const profile = await apiFetch<StaffUserDto>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    lastActivityAtRef.current = Date.now();
    lastThrottleAtRef.current = Date.now();
    setIdleWarningOpen(false);
    setIdleSecondsRemaining(IDLE_WARNING_SECONDS);
    setTimedOutReason(false);
    setLoggedOutExplicitly(false);
    setUser(profile);
    setHasCheckedSession(true);
    return profile;
  }, []);

  const logout = useCallback(async () => {
    setIdleWarningOpen(false);
    setTimedOutReason(false);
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
      setIdleSecondsRemaining(IDLE_WARNING_SECONDS);
    } catch {
      // 401 SESSION_IDLE_TIMEOUT handler redirects cleanly if already expired
    } finally {
      setStayingSignedIn(false);
    }
  }, []);

  // Authenticated-staff sliding idle timer (15 minutes default, warning at T - 60s)
  useEffect(() => {
    if (!user) {
      setIdleWarningOpen(false);
      return;
    }

    lastActivityAtRef.current = Date.now();
    lastThrottleAtRef.current = Date.now();
    const throttleMs = Math.min(1000, Math.max(100, Math.floor(IDLE_TIMEOUT_MS / 4)));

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

    const tickIntervalMs = IDLE_TIMEOUT_MS <= 15_000 ? 200 : 1000;
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - lastActivityAtRef.current;
      if (elapsed >= IDLE_TIMEOUT_MS) {
        void handleIdleTimeoutLogout();
        return;
      }
      if (elapsed >= IDLE_WARN_AT_MS) {
        const remainingSec = Math.max(1, Math.ceil((IDLE_TIMEOUT_MS - elapsed) / 1000));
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
  }, [user, handleIdleTimeoutLogout]);

  const loading = staffPortal ? checking || !hasCheckedSession : false;

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      loggedOutExplicitly,
      timedOutReason,
      login,
      logout,
      refresh,
      staySignedIn,
    }),
    [user, loading, loggedOutExplicitly, timedOutReason, login, logout, refresh, staySignedIn],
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
            For counter and back-office security, inactive staff sessions expire automatically after
            15 minutes.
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

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
