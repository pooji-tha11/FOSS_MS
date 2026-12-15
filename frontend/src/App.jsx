import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AdminRoute, ProtectedRoute } from "./components/ProtectedRoute.jsx";
import { AuthProvider } from "./context/AuthContext.jsx";
import AccessDeniedPage from "./pages/AccessDeniedPage.jsx";
import AuditLogPage from "./pages/AuditLogPage.jsx";
import LoginPage from "./pages/LoginPage.jsx";
import MemberDashboardPage from "./pages/MemberDashboardPage.jsx";
import MembersManagementPage from "./pages/MembersManagementPage.jsx";
import RolesPermissionsPage from "./pages/RolesPermissionsPage.jsx";

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/403" element={<AccessDeniedPage />} />

          <Route element={<ProtectedRoute />}>
            <Route path="/dashboard" element={<MemberDashboardPage />} />
          </Route>

          <Route element={<AdminRoute />}>
            <Route path="/admin/members" element={<MembersManagementPage />} />
            <Route path="/admin/roles" element={<RolesPermissionsPage />} />
            <Route path="/admin/audit-log" element={<AuditLogPage />} />
          </Route>

          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
