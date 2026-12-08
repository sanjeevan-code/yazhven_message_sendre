import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AppLayout } from "@/components/layout/AppLayout";
import { DashboardPage } from "@/pages/DashboardPage";
import { LeadDiscoveryPage } from "@/pages/LeadDiscoveryPage";
import { AllBusinessesPage } from "@/pages/AllBusinessesPage";
import { BusinessDetailsPage } from "@/pages/BusinessDetailsPage";
import { BusinessCategoriesPage } from "@/pages/BusinessCategoriesPage";
import { SearchHistoryPage } from "@/pages/SearchHistoryPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { CampaignsPage } from "@/pages/CampaignsPage";
import { MessageTemplatesPage } from "@/pages/MessageTemplatesPage";
import { MediaLibraryPage } from "@/pages/MediaLibraryPage";
import { WhatsAppSettingsPage } from "@/pages/WhatsAppSettingsPage";
import { SelfHostedWhatsAppPage } from "@/pages/SelfHostedWhatsAppPage";

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/discovery" element={<LeadDiscoveryPage />} />
          <Route path="/businesses" element={<AllBusinessesPage />} />
          <Route path="/businesses/:id" element={<BusinessDetailsPage />} />
          <Route path="/categories" element={<BusinessCategoriesPage />} />
          <Route path="/campaigns" element={<CampaignsPage />} />
          <Route path="/templates" element={<MessageTemplatesPage />} />
          <Route path="/media" element={<MediaLibraryPage />} />
          <Route path="/whatsapp-messaging" element={<SelfHostedWhatsAppPage />} />
          <Route path="/whatsapp-settings" element={<WhatsAppSettingsPage />} />
          <Route path="/history" element={<SearchHistoryPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
