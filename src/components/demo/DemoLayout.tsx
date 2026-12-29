import { Outlet, Link, useLocation } from "react-router-dom";
import { Fragment, useState, useEffect, useRef } from "react";
import { SidebarProvider } from "@/components/ui/sidebar";
import { DemoSidebarSIEM } from "@/components/demo/DemoSidebarSIEM";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ThemeToggle";
import { LanguageSelector } from "@/components/LanguageSelector";
import { SignOut as LogOut, Gear as Settings } from "@phosphor-icons/react";
import { useLanguage } from "@/contexts/LanguageContext";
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

function DemoLayoutContent() {
  const location = useLocation();
  const { t } = useLanguage();
  const [pageKey, setPageKey] = useState(location.pathname);
  const prevPathRef = useRef(location.pathname);

  useEffect(() => {
    if (prevPathRef.current !== location.pathname) {
      prevPathRef.current = location.pathname;
      setPageKey(location.pathname);
    }
  }, [location.pathname]);

  const routeLabels: Record<string, string> = {
    demo: t('route.demo'),
    domains: t('route.domains'),
    "blocked-ips": t('route.blocked_ips'),
    reports: t('route.reports'),
    catalog: t('route.catalog'),
    "domain-risk": t('route.domain_risk'),
    domain: t('route.domain'),
    settings: t('route.settings'),
  };

  const pathSegments = location.pathname.split('/').filter(Boolean);
  const breadcrumbs = pathSegments.map((segment, index) => ({
    label: routeLabels[segment] || decodeURIComponent(segment),
    path: '/' + pathSegments.slice(0, index + 1).join('/'),
    isLast: index === pathSegments.length - 1,
  }));

  return (
    <div className="min-h-screen flex w-full bg-background">
      <DemoSidebarSIEM />

      <main className="flex-1 overflow-auto bg-background">
        {/* Top bar */}
        <div className="sticky top-0 z-20 flex justify-between items-center px-5 py-3.5 border-b border-border bg-background">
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

          <div className="flex items-center gap-1">
            <LanguageSelector />
            <ThemeToggle />

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="h-8 gap-2 px-2">
                  <Avatar className="h-6 w-6">
                    <AvatarFallback className="text-[10px] bg-primary text-primary-foreground">AD</AvatarFallback>
                  </Avatar>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <div className="px-2 py-1.5">
                  <p className="text-sm font-medium truncate">{t('demo.layout.company_name')}</p>
                  <p className="text-xs text-muted-foreground truncate">{t('demo.layout.company_email')}</p>
                </div>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => window.location.href = '/demo/settings'}>
                  <Settings className="mr-2 h-4 w-4" />
                  {t('layout.settings')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => window.location.href = '/login'} className="text-destructive focus:text-destructive">
                  <LogOut className="mr-2 h-4 w-4" />
                  {t('demo.back_to_login')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* Content */}
        <div key={pageKey} className="px-4 py-6 sm:px-8 sm:py-8 lg:px-12 lg:py-10 animate-fade-in">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

export function DemoLayout() {
  return (
    <SidebarProvider>
      <DemoLayoutContent />
    </SidebarProvider>
  );
}
