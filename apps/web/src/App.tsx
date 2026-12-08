import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AppLayout } from "@/components/layout/AppLayout";
import { FindBusinessesPage } from "@/pages/FindBusinessesPage";
import { SendMessagesPage } from "@/pages/SendMessagesPage";
import { TemplatesPage } from "@/pages/TemplatesPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { BusinessDetailsPage } from "@/pages/BusinessDetailsPage";

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/" element={<FindBusinessesPage />} />
          <Route path="/send-messages" element={<SendMessagesPage />} />
          <Route path="/templates" element={<TemplatesPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/businesses/:id" element={<BusinessDetailsPage />} />

          {/* Redirects from old routes */}
          <Route path="/discovery" element={<Navigate to="/" replace />} />
          <Route path="/businesses" element={<Navigate to="/" replace />} />
          <Route path="/categories" element={<Navigate to="/" replace />} />
          <Route path="/history" element={<Navigate to="/" replace />} />
          <Route path="/campaigns" element={<Navigate to="/send-messages" replace />} />
          <Route path="/whatsapp-messaging" element={<Navigate to="/send-messages" replace />} />
          <Route path="/media" element={<Navigate to="/templates" replace />} />
          <Route path="/whatsapp-settings" element={<Navigate to="/settings" replace />} />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
