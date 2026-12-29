import { useEffect, useState } from "react";
import { List as Menu, ArrowLeft } from "@phosphor-icons/react";
import {
  ClientReportIcon,
  HardeningIcon,
  IpBlockIcon,
  RiskGaugeIcon,
  SiemWpShieldIcon,
  WordPressSiteIcon,
} from "@/components/icons/siemwp-icons";
import { NavLink, useLocation, Link } from "react-router-dom";
import { Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem, useSidebar } from "@/components/ui/sidebar";
import { demoDomains } from "@/components/demo/DemoData";
import { applyDemoLink, DEMO_LINKED_EVENT } from "@/components/demo/demo-link-store";
import { DemoFavicon } from "@/components/demo/demo-favicons";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";
import {
  sidebarGroupPadding,
  sidebarIcon,
  sidebarItem,
  sidebarItemCollapsed,
  sidebarSeparator,
  sidebarSubItem,
} from "@/components/sidebar-styles";

export function DemoSidebarSIEM() {
  const { state, toggleSidebar } = useSidebar();
  const location = useLocation();
  const currentPath = location.pathname;
  const { t } = useLanguage();

  const isActive = (path: string) => currentPath === path || currentPath.startsWith(path + "/");

  // Mismo orden e items que el sidebar real del panel (AppSidebar).
  const dashboardItems = [
    { title: t('domains.title'), url: "/demo/domains", icon: WordPressSiteIcon },
    { title: t('nav.domain_risk'), url: "/demo/domain-risk", icon: RiskGaugeIcon },
    { title: t('nav.ip_management'), url: "/demo/blocked-ips", icon: IpBlockIcon },
    { title: t('nav.configuration'), url: "/demo/settings", icon: HardeningIcon },
    { title: t('nav.reports'), url: "/demo/reports", icon: ClientReportIcon },
  ];

  const siemItems = [
    { title: t('nav.general_siem'), url: "/demo", icon: SiemWpShieldIcon },
  ];

  // Lista canónica con el enlazado simulado superpuesto: al completar el
  // mini-wizard, promo.example entra en la sub-lista (4 → 5 dominios). Solo
  // cambian los DATOS: la sub-lista vive en la zona elástica de abajo
  // (min-h-0 flex-1 overflow-hidden), que se recorta antes de generar scroll.
  const [domains, setDomains] = useState(() => applyDemoLink(demoDomains));
  useEffect(() => {
    const onLinked = () => setDomains(applyDemoLink(demoDomains));
    window.addEventListener(DEMO_LINKED_EVENT, onLinked);
    return () => window.removeEventListener(DEMO_LINKED_EVENT, onLinked);
  }, []);

  const registeredDomains = domains
    .filter((domain) => domain.status === 'active')
    .map((domain) => ({
      name: domain.name,
      domain: domain.domain,
      alertCount: domain.alertsCount,
      url: `/demo/domain/${domain.domain.replace(/\./g, '-')}`,
    }));

  const isCollapsed = state === "collapsed";
  const menuButtonClassName = isCollapsed ? sidebarItemCollapsed : sidebarItem;

  return (
    <Sidebar
      className="hidden border-r border-sidebar-border md:flex"
      collapsible="icon">

      {/* Columna de altura exacta del viewport y SIN scroll: el sidebar nunca
          genera barra propia. Los saltos de espaciado van por min-height. */}
      <SidebarContent className="p-0 flex flex-col h-full overflow-hidden">
        {/* Header */}
        <div className={cn(isCollapsed ? 'p-2' : 'px-3 py-3 [@media(min-height:900px)]:py-4', 'shrink-0 transition-all duration-500')}>
          <div className={`flex items-center ${isCollapsed ? 'justify-center' : 'gap-2'} w-full`}>
            {!isCollapsed && (
              <>
                <Link to="/login" className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground" aria-label={t('demo.back_to_login')}>
                  <ArrowLeft className="h-4 w-4" />
                </Link>
                <Link to="/demo" className="flex min-w-0 items-center gap-2.5">
                  <img src="/logo.svg" alt="SIEM WordPress" className="h-6 w-auto shrink-0 object-contain dark:hidden" />
                  <img src="/logo-white.svg" alt="SIEM WordPress" className="hidden h-6 w-auto shrink-0 object-contain dark:block" />
                  <h1 className="whitespace-nowrap text-sm font-medium tracking-normal text-foreground">SIEM WordPress</h1>
                </Link>
              </>
            )}
            {isCollapsed && (
              <button
                onClick={toggleSidebar}
                className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                aria-label={t('sidebar.expand')}>
                <Menu className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Dashboard Section */}
        <SidebarGroup className={cn(sidebarGroupPadding(isCollapsed), 'shrink-0 pt-2 pb-1 [@media(min-height:900px)]:pt-3')}>
          <SidebarGroupContent>
            <SidebarMenu className="space-y-0.5">
              {dashboardItems.map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton asChild isActive={isActive(item.url)} className={menuButtonClassName}>
                    <NavLink
                      to={item.url}
                      className="relative min-w-0 overflow-visible"
                      title={isCollapsed ? item.title : undefined}>
                      <item.icon className={sidebarIcon} />
                      {!isCollapsed && (
                        <span className="truncate transition-opacity duration-300 animate-fade-in flex-1">
                          {item.title}
                        </span>
                      )}
                    </NavLink>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {!isCollapsed && <div className={sidebarSeparator} />}

        {/* SIEM Section — zona elástica: absorbe el espacio sobrante y, si falta,
            se recorta aquí antes que provocar scroll en toda la barra. */}
        <SidebarGroup className={cn(sidebarGroupPadding(isCollapsed), 'min-h-0 flex-1 pt-1 pb-1')}>
          <SidebarGroupContent className="min-h-0 overflow-hidden">
            <SidebarMenu className="space-y-0.5">
              {siemItems.map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton asChild isActive={currentPath === item.url} className={menuButtonClassName}>
                    <NavLink
                      to={item.url}
                      end
                      className="relative min-w-0 overflow-visible"
                      title={isCollapsed ? item.title : undefined}>
                      <item.icon className={sidebarIcon} />
                      {!isCollapsed && (
                        <span className="truncate transition-opacity duration-300 animate-fade-in">
                          {item.title}
                        </span>
                      )}
                    </NavLink>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}

              {/* Registered Domains */}
              {!isCollapsed && registeredDomains.length > 0 && (
                <SidebarMenuSub className="mt-1 mr-0 px-1.5 animate-fade-in">
                  {registeredDomains.map((domain) => (
                    <SidebarMenuSubItem key={domain.domain}>
                      <SidebarMenuSubButton asChild isActive={isActive(domain.url)} className={sidebarSubItem}>
                        <NavLink
                          to={domain.url}
                          className="flex min-w-0 items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <DemoFavicon domain={domain.domain} size={18} className="shrink-0 rounded dark:ring-1 dark:ring-white/15" />
                            <span className="truncate text-sm">{domain.name}</span>
                          </div>
                        </NavLink>
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                  ))}
                </SidebarMenuSub>
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}
