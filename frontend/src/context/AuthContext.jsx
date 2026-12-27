import { createContext, useCallback, useContext, useEffect, useState } from "react";

const AuthContext = createContext(null);

function getCookie(name) {
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.split("=")[1]) : "";
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [maintenance, setMaintenance] = useState({
    maintenance_mode: false,
    maintenance_eta_utc: "",
  });

  // `loading` covers the first load only: raising it later would unmount the open page
  const refreshUser = useCallback(async () => {
    try {
      const [statusRes, meRes] = await Promise.all([
        fetch("/api/v1/status", { credentials: "include" }).catch(() => null),
        fetch("/api/v1/auth/me", { credentials: "include" }),
      ]);

      if (statusRes && statusRes.ok) {
        const st = await statusRes.json();
        setMaintenance({
          maintenance_mode: Boolean(st.maintenance_mode),
          maintenance_eta_utc: st.maintenance_eta_utc || "",
        });
      }

      if (meRes.ok) {
        const me = await meRes.json();
        setUser(me);
        setSessionExpired(false);
        return me;
      }

      const errData = await meRes.json().catch(() => ({}));
      const detail = typeof errData.detail === "string" ? errData.detail : "";
      if (meRes.status === 401 && /expired|revoked/i.test(detail)) {
        setSessionExpired(true);
      }
      setUser(null);
      return null;
    } catch {
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  useEffect(() => {
    function onExpired() {
      setUser(null);
      setSessionExpired(true);
    }
    function onMaintenance() {
      setMaintenance((m) => ({ ...m, maintenance_mode: true }));
      refreshUser();
    }
    window.addEventListener("foss:session-expired", onExpired);
    window.addEventListener("foss:maintenance", onMaintenance);
    return () => {
      window.removeEventListener("foss:session-expired", onExpired);
      window.removeEventListener("foss:maintenance", onMaintenance);
    };
  }, [refreshUser]);

  const clearSessionExpired = useCallback(() => {
    setSessionExpired(false);
  }, []);

  async function loginWithDev(email, password) {
    const res = await fetch("/api/v1/auth/dev-login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 503) {
        setMaintenance((m) => ({ ...m, maintenance_mode: true }));
      }
      const err = new Error(data.detail || "Incorrect email or password");
      err.status = res.status;
      throw err;
    }
    setSessionExpired(false);
    return await refreshUser();
  }

  async function logout() {
    await fetch("/api/v1/auth/logout", {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRF-Token": getCookie("foss_csrf") },
    });
    setUser(null);
    setSessionExpired(false);
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        maintenance,
        sessionExpired,
        clearSessionExpired,
        loginWithDev,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
