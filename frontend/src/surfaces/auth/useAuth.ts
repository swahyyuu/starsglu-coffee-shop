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

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
