import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { LanguageProvider } from "@/contexts/LanguageContext";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { AppLayout } from "@/components/AppLayout";
import ErrorBoundary from "./components/ErrorBoundary";
import PerformanceOptimizer from "@/components/PerformanceOptimizer";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { useLanguage } from "@/contexts/LanguageContext";
import { OrganizationGuard } from "./components/OrganizationGuard";

// Eager: solo lo que se necesita para pintar la primera pantalla (login) y el
// chrome de /app. El resto de páginas se carga bajo demanda (React.lazy) para
// sacar del bundle inicial recharts, pdf-lib y los catálogos de alertas.
import ProductionLogin from "./pages/ProductionLogin";
import NotFound from "./pages/NotFound";

const ProtectedAdminRoute = lazy(() => import("./components/ProtectedAdminRoute"));
const MfaChallenge = lazy(() => import("./pages/MfaChallenge"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const AuthConfirm = lazy(() => import("./pages/AuthConfirm"));
const CheckEmail = lazy(() => import("./pages/CheckEmail"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const DomainDetail = lazy(() => import("./pages/DomainDetail"));
const SIEM = lazy(() => import("./pages/SIEM"));
const DemoSIEM = lazy(() => import("./pages/DemoSIEM"));
const DemoDomains = lazy(() => import("./pages/demo/DemoDomains"));
const DemoBlockedIPs = lazy(() => import("./pages/demo/DemoBlockedIPs"));
const DemoReports = lazy(() => import("./pages/demo/DemoReports"));
const DemoCatalog = lazy(() => import("./pages/demo/DemoCatalog"));
const DemoDomainRisk = lazy(() => import("./pages/demo/DemoDomainRisk"));
const DemoDomainDetail = lazy(() => import("./pages/demo/DemoDomainDetail"));
const DemoSettings = lazy(() => import("./pages/demo/DemoSettings"));
const DemoLayout = lazy(() => import("./components/demo/DemoLayout").then(m => ({ default: m.DemoLayout })));
const Settings = lazy(() => import("./pages/Settings"));
const AddDomain = lazy(() => import("./pages/AddDomain"));
const DomainManagement = lazy(() => import("./pages/DomainManagement").then(m => ({ default: m.DomainManagement })));
const BlockedIPs = lazy(() => import("./pages/BlockedIPs"));
const DomainRiskScore = lazy(() => import("./pages/DomainRiskScore"));
const Reports = lazy(() => import("./pages/Reports"));
const SecuritySettings = lazy(() => import("./pages/SecuritySettings"));
const AutomationEditor = lazy(() => import("./pages/AutomationEditor"));
const BulkAutomationCreator = lazy(() => import("./pages/BulkAutomationCreator"));
const NotificationRuleEditor = lazy(() => import("./pages/NotificationRuleEditor"));

const queryClient = new QueryClient();

// AppRoutes component that has access to AuthProvider context
const AppRoutes = () => {
  const { user, loading, mfaPending } = useAuth();
  const { t } = useLanguage();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <LoadingSpinner brand message={t('common.loading')} />
      </div>
    );
  }

  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-background">
          <LoadingSpinner brand message={t('common.loading')} />
        </div>
      }
    >
    <Routes>
      {/* Completely public routes - no authentication required */}
      <Route path="/" element={<Navigate to={user ? "/app" : "/login"} replace />} />

      <Route path="/demo" element={<DemoLayout />}>
        <Route index element={<DemoSIEM />} />
        <Route path="domains" element={<DemoDomains />} />
        <Route path="blocked-ips" element={<DemoBlockedIPs />} />
        <Route path="reports" element={<DemoReports />} />
        <Route path="catalog" element={<DemoCatalog />} />
        <Route path="domain-risk" element={<DemoDomainRisk />} />
        <Route path="domain/:name" element={<DemoDomainDetail />} />
        <Route path="settings" element={<DemoSettings />} />
      </Route>
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/auth/confirm" element={<AuthConfirm />} />
      <Route path="/auth/check-email" element={<CheckEmail />} />

      {/* Login route (public) */}
      <Route
        path="/login"
        element={user ? (mfaPending ? <MfaChallenge /> : <Navigate to="/app" replace />) : <ProductionLogin />}
      />
      
      {/* Admin panel route - independent authentication with protected route */}
      <Route 
        path="/admin" 
        element={<ProtectedAdminRoute />}
      />
      
      {/* Registro: la misma pantalla que /login, en modo «Crear cuenta». */}
      <Route
        path="/register"
        element={user ? (mfaPending ? <MfaChallenge /> : <Navigate to="/app" replace />) : <ProductionLogin />}
      />

      {/* App routes - require user authentication */}
      <Route path="/app/*" element={
        <Routes>
          <Route 
            path="/*" 
            element={user ? (mfaPending ? <MfaChallenge /> : <OrganizationGuard><AppLayout /></OrganizationGuard>) : <Navigate to="/login" replace />}
          >
            <Route index element={<Navigate to="/app/domains" replace />} />
            <Route path="dashboard" element={<Dashboard />} />
            <Route path="siem" element={<SIEM />} />
            <Route path="domain/:id" element={<DomainDetail />} />
            <Route path="add-domain" element={<AddDomain />} />
            <Route path="domains" element={<DomainManagement />} />
            <Route path="settings" element={<Settings />} />
            <Route path="settings/:section" element={<Settings />} />
            <Route path="blocked-ips" element={<BlockedIPs />} />
            <Route path="domain-risk" element={<DomainRiskScore />} />
            <Route path="reports" element={<Reports />} />
            <Route path="reports/automation/new" element={<AutomationEditor />} />
            <Route path="reports/automation/:id" element={<AutomationEditor />} />
            <Route path="reports/automation/bulk" element={<BulkAutomationCreator />} />
            <Route path="security-settings" element={<SecuritySettings />} />
            <Route path="security-settings/notification/new" element={<NotificationRuleEditor />} />
            <Route path="security-settings/notification/:id" element={<NotificationRuleEditor />} />
          </Route>
        </Routes>
      } />
      
      <Route path="*" element={<NotFound />} />
    </Routes>
    </Suspense>
  );
};

const App = () => {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <LanguageProvider>
            <AuthProvider>
              <TooltipProvider>
                <BrowserRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
                  <PerformanceOptimizer />
                  <AppRoutes />
                </BrowserRouter>
                <Toaster />
                <Sonner />
              </TooltipProvider>
            </AuthProvider>
          </LanguageProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
};

export default App;
