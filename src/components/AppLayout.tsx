import { Outlet, Link, useLocation, useNavigate } from "react-router-dom";
import { Fragment, Suspense } from "react";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { SidebarProvider, SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/AppSidebar";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import { SignOut as LogOut, Gear as Settings } from "@phosphor-icons/react";
import UpdateAnnouncementBanner from "@/components/UpdateAnnouncementBanner";
import ErrorBoundary from "@/components/ErrorBoundary";
import { ContentErrorFallback } from "@/components/ContentErrorFallback";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { useLanguage } from "@/contexts/LanguageContext";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

function AppLayoutContent() {
  const { signOut, user, profile } = useAuth();
  const { toast } = useToast();
  const { t } = useLanguage();
  const { state } = useSidebar();
  const location = useLocation();
  const navigate = useNavigate();

  const isCollapsed = state === "collapsed";

  const routeLabels: Record<string, string> = {
    app: "Dashboard",
    domains: t('route.domains'),
    siem: t('route.siem'),
    settings: t('route.settings'),
    "blocked-ips": t('route.blocked_ips'),
    "add-domain": t('route.add_domain'),
    reports: t('route.reports'),
    "domain-risk": t('route.domain_risk'),
    "security-settings": t('nav.configuration'),
  };

  const handleLogout = async () => {
    try {
      await signOut();
      toast({
        title: t('layout.logout_success'),
        description: t('layout.logout_success'),
      });
    } catch (error) {
      toast({
        variant: "destructive",
        title: t('common.error'),
        description: t('layout.logout_error'),
      });
    }
  };

  const pathSegments = location.pathname.split('/').filter(Boolean);
  const breadcrumbs = pathSegments.map((segment, index) => ({
    label: routeLabels[segment] || segment,
    path: '/' + pathSegments.slice(0, index + 1).join('/'),
    isLast: index === pathSegments.length - 1,
  }));

  const userInitials = profile?.full_name
    ? profile.full_name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
    : user?.email?.[0]?.toUpperCase() || 'U';

  return <div className="min-h-screen flex w-full bg-background">
      <AppSidebar />
      <main className={`flex-1 overflow-auto transition-all duration-500 ease-in-out ${isCollapsed ? 'ml-0' : 'ml-0'}`}>
        <div className="sticky top-0 z-30 flex justify-between items-center px-5 py-3.5 border-b border-border bg-background">
          {/* Breadcrumb */}
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger className="md:hidden" />
            <Breadcrumb>
              <BreadcrumbList>
                {breadcrumbs.map((crumb, i) => (
                  <Fragment key={crumb.path}>
                    {i > 0 && <BreadcrumbSeparator />}
                    <BreadcrumbItem>
                      {crumb.isLast ? (
                        <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
                      ) : (
                        <BreadcrumbLink asChild>
                          <Link to={crumb.path}>{crumb.label}</Link>
                        </BreadcrumbLink>
                      )}
                    </BreadcrumbItem>
                  </Fragment>
                ))}
              </BreadcrumbList>
            </Breadcrumb>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-1">
            <ThemeToggle />

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="h-8 gap-2 px-2">
                  <Avatar className="h-6 w-6">
                    <AvatarImage src={profile?.avatar_url || undefined} />
                    <AvatarFallback className="text-[10px] bg-primary text-primary-foreground">{userInitials}</AvatarFallback>
                  </Avatar>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <div className="px-2 py-1.5">
                  <p className="text-sm font-medium truncate">{profile?.full_name || user?.email}</p>
                  <p className="text-xs text-muted-foreground truncate">{user?.email}</p>
                </div>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => navigate('/app/settings')}>
                  <Settings className="mr-2 h-4 w-4" />
                  {t('layout.settings')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:text-destructive">
                  <LogOut className="mr-2 h-4 w-4" />
                  {t('layout.logout')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

        </div>
        <div className={`px-4 py-6 sm:py-8 transition-all duration-500 ease-in-out ${isCollapsed ? 'sm:px-10' : 'sm:px-8'}`}>
          <UpdateAnnouncementBanner />
          {/* Las páginas de /app son lazy: este Suspense mantiene sidebar y
              header montados mientras se descarga el chunk de la ruta. */}
          {/* Boundary de nivel de contenido: un fallo de render de una página
              queda contenido aquí (la barra lateral sigue viva) en vez de que el
              boundary raíz reemplace toda la app por una pantalla 500. key por
              ruta = se resetea al navegar a otra sección. */}
          <ErrorBoundary key={location.pathname} fallback={ContentErrorFallback}>
            <Suspense
              fallback={
                <div className="flex items-center justify-center py-24">
                  <LoadingSpinner message={t('common.loading')} />
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </div>
      </main>
    </div>;
}
export const AppLayout = () => {
  return <SidebarProvider>
      <AppLayoutContent />
    </SidebarProvider>;
};
