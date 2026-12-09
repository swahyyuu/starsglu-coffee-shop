import { createContext, useContext } from 'react';
import type { StaffUserDto } from '@starsglu/contracts';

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

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
