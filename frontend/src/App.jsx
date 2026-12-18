import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import { AdminRoute, ProtectedRoute } from "./components/ProtectedRoute.jsx";
import { AuthProvider } from "./context/AuthContext.jsx";
import AccessDeniedPage from "./pages/AccessDeniedPage.jsx";
import AdminDashboardPage from "./pages/AdminDashboardPage.jsx";
import AllProjectsAdminPage from "./pages/AllProjectsAdminPage.jsx";
import AllTicketsAdminPage from "./pages/AllTicketsAdminPage.jsx";
import AuditLogPage from "./pages/AuditLogPage.jsx";
import ClubSettingsPage from "./pages/ClubSettingsPage.jsx";
import CreateEditProjectPage from "./pages/CreateEditProjectPage.jsx";
import CreateTicketPage from "./pages/CreateTicketPage.jsx";
import GlobalSearchPage from "./pages/GlobalSearchPage.jsx";
import HelpContactPage from "./pages/HelpContactPage.jsx";
import LoginPage from "./pages/LoginPage.jsx";
import MaintenancePage from "./pages/MaintenancePage.jsx";
import MemberDashboardPage from "./pages/MemberDashboardPage.jsx";
import MemberProfilePage from "./pages/MemberProfilePage.jsx";
import MembersManagementPage from "./pages/MembersManagementPage.jsx";
import MyProfilePage from "./pages/MyProfilePage.jsx";
import MyProjectsPage from "./pages/MyProjectsPage.jsx";
import MyTasksPage from "./pages/MyTasksPage.jsx";
import NotFoundPage from "./pages/NotFoundPage.jsx";
import NotificationsPage from "./pages/NotificationsPage.jsx";
import ProfileSetupWizardPage from "./pages/ProfileSetupWizardPage.jsx";
import ProjectBacklogPage from "./pages/ProjectBacklogPage.jsx";
import ProjectBoardPage from "./pages/ProjectBoardPage.jsx";
import ProjectOverviewPage from "./pages/ProjectOverviewPage.jsx";
import ProjectSettingsPage from "./pages/ProjectSettingsPage.jsx";
import RolesPermissionsPage from "./pages/RolesPermissionsPage.jsx";
import ServerErrorPage from "./pages/ServerErrorPage.jsx";
import SessionExpiredPage from "./pages/SessionExpiredPage.jsx";
import SprintDetailPage from "./pages/SprintDetailPage.jsx";
import SprintRetroPage from "./pages/SprintRetroPage.jsx";
import SprintsListPage from "./pages/SprintsListPage.jsx";
import TeamDirectoryPage from "./pages/TeamDirectoryPage.jsx";
import TicketDetailPage from "./pages/TicketDetailPage.jsx";
import TicketsListPage from "./pages/TicketsListPage.jsx";

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/403" element={<AccessDeniedPage />} />
            <Route path="/500" element={<ServerErrorPage />} />
            <Route path="/session-expired" element={<SessionExpiredPage />} />
            <Route path="/maintenance" element={<MaintenancePage />} />

            <Route element={<ProtectedRoute />}>
              <Route path="/onboarding/profile" element={<ProfileSetupWizardPage />} />
              <Route path="/dashboard" element={<MemberDashboardPage />} />
              <Route path="/projects" element={<MyProjectsPage />} />
              <Route path="/my-tasks" element={<MyTasksPage />} />
              <Route path="/sprints" element={<SprintsListPage />} />
              <Route path="/sprints/:sprintId" element={<SprintDetailPage />} />
              <Route path="/sprints/:sprintId/retro" element={<SprintRetroPage />} />
              <Route path="/tickets" element={<TicketsListPage />} />
              <Route path="/tickets/new" element={<CreateTicketPage />} />
              <Route path="/tickets/:ticketId" element={<TicketDetailPage />} />
              <Route path="/team" element={<TeamDirectoryPage />} />
              <Route path="/team/:memberId" element={<MemberProfilePage />} />
              <Route path="/notifications" element={<NotificationsPage />} />
              <Route path="/search" element={<GlobalSearchPage />} />
              <Route path="/help" element={<HelpContactPage />} />
              <Route path="/projects/:projectId" element={<ProjectOverviewPage />} />
              <Route path="/projects/:projectId/board" element={<ProjectBoardPage />} />
              <Route path="/projects/:projectId/backlog" element={<ProjectBacklogPage />} />
              <Route path="/projects/:projectId/settings" element={<ProjectSettingsPage />} />
              <Route path="/profile" element={<MyProfilePage />} />
            </Route>

            <Route element={<AdminRoute />}>
              <Route path="/admin" element={<AdminDashboardPage />} />
              <Route path="/admin/members" element={<MembersManagementPage />} />
              <Route path="/admin/roles" element={<RolesPermissionsPage />} />
              <Route path="/admin/projects" element={<AllProjectsAdminPage />} />
              <Route path="/admin/projects/new" element={<CreateEditProjectPage />} />
              <Route path="/admin/projects/:projectId/edit" element={<CreateEditProjectPage />} />
              <Route path="/admin/tickets" element={<AllTicketsAdminPage />} />
              <Route path="/admin/audit-log" element={<AuditLogPage />} />
              <Route path="/admin/settings" element={<ClubSettingsPage />} />
            </Route>

            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  );
}
