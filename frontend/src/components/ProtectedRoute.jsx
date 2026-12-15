import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";

function WorkspaceLoading() {
  return (
    <main className="min-h-screen w-full bg-near-black flex flex-col items-center justify-center px-6">
      <div className="flex flex-col items-center gap-4">
        <span className="font-headline text-headline-lg text-on-dark">FOSS Club</span>
        <div className="w-48 h-1 bg-charcoal rounded-full overflow-hidden">
          <div className="h-full w-2/3 bg-foss-green rounded-full animate-pulse" />
        </div>
        <p className="font-body text-body-md text-on-dark-muted">Loading your workspace</p>
      </div>
    </main>
  );
}

export function ProtectedRoute() {
  const { user, loading } = useAuth();
  if (loading) return <WorkspaceLoading />;
  if (!user) return <Navigate to="/login" replace />;
  return <Outlet />;
}

export function AdminRoute() {
  const { user, loading } = useAuth();
  if (loading) return <WorkspaceLoading />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== "club_admin") return <Navigate to="/403" replace />;
  return <Outlet />;
}
