import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import WorkspaceLoading from "./WorkspaceLoading.jsx";

export function ProtectedRoute() {
  const { user, loading, maintenance, sessionExpired } = useAuth();
  const location = useLocation();

  if (loading) return <WorkspaceLoading />;
  if (sessionExpired) return <Navigate to="/session-expired" replace />;
  if (maintenance?.maintenance_mode && user?.role !== "club_admin") {
    return <Navigate to="/maintenance" replace />;
  }
  if (!user) return <Navigate to="/login" replace />;

  if (!user.onboarding_completed && location.pathname !== "/onboarding/profile") {
    return <Navigate to="/onboarding/profile" replace />;
  }
  return <Outlet />;
}

export function AdminRoute() {
  const { user, loading, sessionExpired } = useAuth();

  if (loading) return <WorkspaceLoading />;
  if (sessionExpired) return <Navigate to="/session-expired" replace />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== "club_admin") return <Navigate to="/403" replace />;
  return <Outlet />;
}
