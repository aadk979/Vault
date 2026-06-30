'use client';

import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, setTokens, clearTokens, getAccess } from './api';

export interface Me {
  user: {
    id: string;
    email: string;
    email_verified: boolean;
    display_name: string | null;
    role: 'user' | 'admin';
    status: string;
    referral_code: string | null;
  };
  storage: { quota_bytes: number; used_bytes: number; available_bytes: number } | null;
}

interface AuthCtx {
  me: Me | null;
  loading: boolean;
  refresh: () => Promise<void>;
  login: (access: string, refresh: string) => Promise<void>;
  logout: () => void;
}

const Ctx = createContext<AuthCtx>(null as any);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!getAccess()) {
      setMe(null);
      setLoading(false);
      return;
    }
    try {
      const data = await api<Me>('/user/me');
      setMe(data);
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const login = useCallback(
    async (access: string, refreshTok: string) => {
      setTokens(access, refreshTok);
      await refresh();
    },
    [refresh]
  );

  const logout = useCallback(() => {
    clearTokens();
    setMe(null);
    if (typeof window !== 'undefined') window.location.href = '/login/';
  }, []);

  return <Ctx.Provider value={{ me, loading, refresh, login, logout }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
