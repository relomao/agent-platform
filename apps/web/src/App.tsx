import { Routes, Route, Navigate } from "react-router-dom";
import { auth } from "./lib/auth";
import { LoginPage } from "./features/auth/LoginPage";
import { AppShell } from "./components/layout/AppShell";
import { SettingsLayout } from "./features/settings/SettingsLayout";
import { ModelProviderSettings } from "./features/settings/ModelProviderSettings";
import { ProfileSettings } from "./features/settings/ProfileSettings";
import { WorkspaceSettings } from "./features/settings/WorkspaceSettings";
import { BillingSettings } from "./features/settings/BillingSettings";
import { ApprovalSettings } from "./features/settings/ApprovalSettings";
import { NotificationSettings } from "./features/settings/NotificationSettings";
import { McpServersSettings } from "./features/settings/McpServersSettings";
import { ChatPage } from "./features/chat/ChatPage";
import { RunHistoryPage } from "./features/runhistory/RunHistoryPage";
import { AgentOrchestration } from "./features/settings/AgentOrchestration";
import { Placeholder } from "./components/Placeholder";

function RequireAuth({ children }: { children: React.ReactNode }) {
  return auth.isAuthed() ? <>{children}</> : <Navigate to="/login" replace />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route path="/chat" element={<ChatPage />} />
        <Route path="/runs" element={<RunHistoryPage />} />
        <Route path="/settings" element={<SettingsLayout />}>
          <Route index element={<Navigate to="provider" replace />} />
          <Route path="agents" element={<AgentOrchestration />} />
          <Route path="provider" element={<ModelProviderSettings />} />
          <Route path="profile" element={<ProfileSettings />} />
          <Route path="workspace" element={<WorkspaceSettings />} />
          <Route path="billing" element={<BillingSettings />} />
          <Route path="approval" element={<ApprovalSettings />} />
          <Route path="notify" element={<NotificationSettings />} />
          <Route path="mcp" element={<McpServersSettings />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/chat" replace />} />
    </Routes>
  );
}
