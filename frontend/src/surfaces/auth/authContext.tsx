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
import { useLocation } from 'react-router-dom';
import type { StaffUserDto } from '@starsglu/contracts';
import { ApiClientError, apiFetch } from '../../shared/apiClient';

export interface AuthContextValue {
  user: StaffUserDto | null;
  loading: boolean;
  loggedOutExplicitly: boolean;
  login: (username: string, password: string) => Promise<StaffUserDto>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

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
  const staffPortal = isStaffPortalPath(location.pathname);

  const [user, setUser] = useState<StaffUserDto | null>(null);
  const [hasCheckedSession, setHasCheckedSession] = useState<boolean>(false);
  const [checking, setChecking] = useState<boolean>(false);
  const [loggedOutExplicitly, setLoggedOutExplicitly] = useState<boolean>(false);
  const inFlightRef = useRef<Promise<void> | null>(null);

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
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 401) {
          setUser(null);
        } else {
          setUser(null);
        }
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
    setUser(profile);
    setLoggedOutExplicitly(false);
    setHasCheckedSession(true);
    return profile;
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch<void>('/api/v1/auth/logout', { method: 'POST' });
    } finally {
      setLoggedOutExplicitly(true);
      setUser(null);
      setHasCheckedSession(true);
    }
  }, []);

  const loading = staffPortal ? checking || !hasCheckedSession : false;

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      loggedOutExplicitly,
      login,
      logout,
      refresh,
    }),
    [user, loading, loggedOutExplicitly, login, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
