import { createContext, useContext } from 'react';
import type {
  LoginChallengeResponse,
  StaffUserDto,
  TotpSetupVerifyResponse,
} from '@starsglu/contracts';

export interface AuthContextValue {
  user: StaffUserDto | null;
  loading: boolean;
  loggedOutExplicitly: boolean;
  timedOutReason: boolean;
  login: (username: string, password: string) => Promise<LoginChallengeResponse>;
  verifyTotpSetup: (challengeToken: string, totpCode: string) => Promise<TotpSetupVerifyResponse>;
  verifyTotpLogin: (
    challengeToken: string,
    code: string,
    useBackupCode?: boolean,
  ) => Promise<StaffUserDto>;
  completeAuthenticatedLogin: (profile: StaffUserDto) => void;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  staySignedIn: () => Promise<void>;
}

export const LOGIN_NOTICE_STORAGE_KEY = 'starsglu_login_notice';

export function writeLoginNotice(notice: 'timeout'): void {
  try {
    window.sessionStorage.setItem(LOGIN_NOTICE_STORAGE_KEY, notice);
  } catch {
    // sessionStorage unavailable
  }
}

export function consumeLoginNotice(): 'timeout' | null {
  try {
    const val = window.sessionStorage.getItem(LOGIN_NOTICE_STORAGE_KEY);
    if (val === 'timeout') {
      window.sessionStorage.removeItem(LOGIN_NOTICE_STORAGE_KEY);
      return 'timeout';
    }
    return null;
  } catch {
    return null;
  }
}

export function clearLoginNotice(): void {
  try {
    window.sessionStorage.removeItem(LOGIN_NOTICE_STORAGE_KEY);
  } catch {
    // sessionStorage unavailable
  }
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
