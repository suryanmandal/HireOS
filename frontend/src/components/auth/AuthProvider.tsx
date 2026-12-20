"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { authApi, getStoredToken, setStoredToken } from "@/lib/api";
import type { User, UserRole } from "@/lib/types";

const GUEST_ROLE_KEY = "hireos_guest_role";

const GUEST_FULL_NAMES: Record<UserRole, string> = {
  recruiter: "Guest Recruiter",
  employee: "Guest Employee",
  candidate: "Guest Candidate",
};

function isUserRole(value: string | null): value is UserRole {
  return value === "recruiter" || value === "employee" || value === "candidate";
}

function makeLocalGuestUser(role: UserRole): User {
  return {
    id: `guest-${role}`,
    email: `${role}-guest@hireos.io`,
    fullName: GUEST_FULL_NAMES[role],
    role,
    isGuest: true,
    createdAt: new Date().toISOString(),
  };
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (payload: {
    email: string;
    password: string;
    fullName: string;
    role: UserRole;
  }) => Promise<User>;
  enterGuestMode: (role: UserRole) => Promise<User>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const router = useRouter();

  useEffect(() => {
    const token = getStoredToken();
    const savedGuestRole =
      typeof window !== "undefined"
        ? window.localStorage.getItem(GUEST_ROLE_KEY)
        : null;

    if (!token) {
      if (isUserRole(savedGuestRole)) {
        setUser(makeLocalGuestUser(savedGuestRole));
      }
      setLoading(false);
      return;
    }

    let cancelled = false;
    authApi
      .me()
      .then((res) => {
        if (!cancelled) setUser(res.user);
      })
      .catch(() => {
        if (!cancelled) {
          setStoredToken(null);
          if (isUserRole(savedGuestRole)) {
            setUser(makeLocalGuestUser(savedGuestRole));
          } else {
            setUser(null);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await authApi.login(email, password);
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(GUEST_ROLE_KEY);
    }
    setStoredToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const register = useCallback(
    async (payload: {
      email: string;
      password: string;
      fullName: string;
      role: UserRole;
    }) => {
      const res = await authApi.register(payload);
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(GUEST_ROLE_KEY);
      }
      setStoredToken(res.token);
      setUser(res.user);
      return res.user;
    },
    [],
  );

  const enterGuestMode = useCallback(async (role: UserRole) => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(GUEST_ROLE_KEY, role);
    }
    try {
      const res = await authApi.guest(role);
      setStoredToken(res.token);
      setUser(res.user);
      return res.user;
    } catch {
      const fallbackUser = makeLocalGuestUser(role);
      setStoredToken(null);
      setUser(fallbackUser);
      return fallbackUser;
    }
  }, []);

  const logout = useCallback(() => {
    setStoredToken(null);
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(GUEST_ROLE_KEY);
    }
    setUser(null);
    router.push("/");
  }, [router]);

  const value = useMemo(
    () => ({ user, loading, login, register, enterGuestMode, logout }),
    [user, loading, login, register, enterGuestMode, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
