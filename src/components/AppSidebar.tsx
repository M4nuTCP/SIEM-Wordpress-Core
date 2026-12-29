import { useState, useCallback, useEffect } from "react";
import { Warning as AlertTriangle, ArrowCircleUp, CaretLineRight as PanelLeftOpen, X } from "@phosphor-icons/react";
import {
  ClientReportIcon,
  HardeningIcon,
  IpBlockIcon,
  RiskGaugeIcon,
  SiemWpShieldIcon,
  WordPressSiteIcon,
} from "@/components/icons/siemwp-icons";
import { NavLink, useLocation } from "react-router-dom";
import { useSites } from "@/hooks/useSites";
import { useLanguage } from "@/contexts/LanguageContext";
import { useUnreadAlertCounts } from "@/hooks/useUnreadAlertCounts";
import { usePluginUpdateNotice } from "@/hooks/usePluginUpdateNotice";
import { useAutomatedDomainOverview } from "@/hooks/useAutomatedDomainOverview";
import {
  useDismissedFailedDeliveries,
  countActiveFailedDeliveries,
} from "@/hooks/useDismissedFailedDeliveries";
import { Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem, useSidebar, SidebarResizeHandle } from "@/components/ui/sidebar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import {
  sidebarGroupPadding,
  sidebarIcon,
  sidebarItem,
  sidebarItemCollapsed,
  sidebarSeparator,
  sidebarSubItem,
} from "@/components/sidebar-styles";

function DismissableBadge({ count, onDismiss, variant = 'security' }: { count: number; onDismiss: (e: React.MouseEvent) => void; variant?: 'security' | 'info' }) {
  const [hovered, setHovered] = useState(false);
  const { t } = useLanguage();
  const isInfo = variant === 'info';
  return (
    <span
      className={`flex-shrink-0 h-[20px] min-w-[20px] px-1 rounded-sm text-[10px] font-bold flex items-center justify-center cursor-pointer transition-all duration-200 shadow-sm ${
        isInfo
          ? 'bg-blue-500 text-white hover:bg-blue-600'
          : 'bg-destructive text-destructive-foreground hover:bg-destructive/90'
      }`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={onDismiss}
      title={hovered ? t('sidebar.dismiss_notifications') : undefined}
    >
      {hovered ? <X className="h-2.5 w-2.5" /> : (count > 99 ? '99+' : count)}
    </span>
  );
}

export function AppSidebar() {
  const { sites, sitesWithHeartbeat } = useSites();
  const { t } = useLanguage();

  const activeSites = sites.filter(site => site.status === 'active');
  const activeSiteIds = activeSites.map(s => s.id);
  const unreadCounts = useUnreadAlertCounts(activeSiteIds);

  const [dismissedCounts, setDismissedCounts] = useState<Record<string, number>>(() => {
    try {
      const stored = localStorage.getItem('siemwp_dismissed_badge_counts');
      return stored ? JSON.parse(stored) : {};
    } catch { return {}; }
  });

  const dismissBadge = useCallback((siteId: string, currentCount: number) => {
    setDismissedCounts(prev => {
      const next = { ...prev, [siteId]: currentCount };
      localStorage.setItem('siemwp_dismissed_badge_counts', JSON.stringify(next));
      return next;
    });
  }, []);

  useEffect(() => {
    const handleStorageChange = () => {
      try {
        const stored = localStorage.getItem('siemwp_dismissed_badge_counts');
        if (stored) setDismissedCounts(JSON.parse(stored));
      } catch {
        // Ignore malformed localStorage state and keep the current badge counts.
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);


  const inactiveDomains = sitesWithHeartbeat.filter(
    site => site.heartbeatStatus === 'critical' || site.heartbeatStatus === 'never'
  );
  const { outdatedPluginCount, latestPluginVersion } = usePluginUpdateNotice(sitesWithHeartbeat);

  const { data: domainOverview } = useAutomatedDomainOverview(true);
  const { dismissedIds: dismissedFailedDeliveries } = useDismissedFailedDeliveries();
  const failedDeliveriesCount = countActiveFailedDeliveries(
    domainOverview,
    dismissedFailedDeliveries
  );

  const dashboardItems = [{
    title: t('domains.title'),
    url: "/app/domains",
    icon: WordPressSiteIcon,
    badge: inactiveDomains.length > 0 ? inactiveDomains.length : undefined,
    pluginUpdateBadge: outdatedPluginCount > 0 ? outdatedPluginCount : undefined
  }, {
    title: t('nav.domain_risk'),
    url: "/app/domain-risk",
    icon: RiskGaugeIcon
  }, {
    title: t('nav.ip_management'),
    url: "/app/blocked-ips",
    icon: IpBlockIcon
  }, {
    title: t('nav.configuration'),
    url: "/app/security-settings",
    icon: HardeningIcon
  }, {
    title: t('nav.reports'),
    url: "/app/reports",
    icon: ClientReportIcon,
    badge: failedDeliveriesCount > 0 ? failedDeliveriesCount : undefined
  }];

  const siemItems = [{
    title: t('nav.general_siem'),
    url: "/app/siem",
    icon: SiemWpShieldIcon
  }];

  const { state, toggleSidebar } = useSidebar();
  const location = useLocation();
  const currentPath = location.pathname;
  const isCollapsed = state === "collapsed";

  const isRouteActive = useCallback((path: string, exact = false) => {
    if (exact) {
      return currentPath === path;
    }
    return currentPath === path || currentPath.startsWith(`${path}/`);
  }, [currentPath]);

  const isDomainSubRouteActive = isRouteActive('/app/domain');

  const registeredDomains = activeSites.map(site => {
    const initials = site.name
      .split(' ')
      .map(word => word[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
    
    const raw = unreadCounts[site.id] || { security: 0, info: 0 };
    const dismissedSec = dismissedCounts[`${site.id}_security`] || 0;
    const dismissedInfo = dismissedCounts[`${site.id}_info`] || 0;

    return {
      id: site.id,
      name: site.name,
      domain: site.domain,
      rawSecurityCount: raw.security,
      rawInfoCount: raw.info,
      securityCount: raw.security > dismissedSec ? raw.security - dismissedSec : 0,
      infoCount: raw.info > dismissedInfo ? raw.info - dismissedInfo : 0,
      initials,
      avatarUrl: site.avatar_url,
      url: `/app/domain/${site.name.replace(/\s+/g, '-')}`
    };
  });

  const menuButtonClassName = isCollapsed ? sidebarItemCollapsed : sidebarItem;

  return (
    <Sidebar className="border-r border-sidebar-border" collapsible="icon">
      <SidebarContent className="p-0 flex flex-col h-full">
        {/* Header */}
        <div className={cn(isCollapsed ? 'p-2' : 'px-3 py-3 [@media(min-height:900px)]:py-4', 'transition-all duration-500')}>
          <div className={`flex items-center ${isCollapsed ? 'justify-center' : 'gap-2.5 px-1.5'} w-full`}>
            {isCollapsed ? (
              <button onClick={toggleSidebar} className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground" aria-label={t('sidebar.expand')}>
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            ) : (
              <>
                <img src="/logo.svg" alt="SIEM WordPress" className="h-6 w-auto shrink-0 object-contain dark:hidden" />
                <img src="/logo-white.svg" alt="SIEM WordPress" className="hidden h-6 w-auto shrink-0 object-contain dark:block" />
                <h1 className="whitespace-nowrap text-sm font-medium tracking-normal text-foreground">SIEM WordPress</h1>
              </>
            )}
          </div>
        </div>

        {/* Dashboard Section */}
        <SidebarGroup className={cn(sidebarGroupPadding(isCollapsed), 'pt-2 pb-1 [@media(min-height:900px)]:pt-3')}>
          <SidebarGroupContent>
            <SidebarMenu className="space-y-0.5">
              {dashboardItems.map(item => {
                const itemIsActive = isRouteActive(item.url, 'exact' in item && item.exact === true);

                return (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton asChild isActive={itemIsActive} className={menuButtonClassName}>
                      <NavLink
                        to={item.url}
                        end={'exact' in item && item.exact === true}
                        title={
                          isCollapsed && 'pluginUpdateBadge' in item && item.pluginUpdateBadge
                            ? `${item.title} · ${t('sidebar.plugin_updates_pending', { count: item.pluginUpdateBadge })}${latestPluginVersion ? ` (v${latestPluginVersion})` : ''}`
                            : isCollapsed ? item.title : undefined
                        }
                        className="relative min-w-0 overflow-visible"
                      >
                        <item.icon className={sidebarIcon} />
                        {!isCollapsed && (
                          <span className="flex min-w-0 flex-1 items-center gap-2 transition-opacity duration-300 animate-fade-in">
                            <span className="min-w-0 truncate">{item.title}</span>
                          </span>
                        )}
                        {!isCollapsed && ((item.badge && item.badge > 0) || ('pluginUpdateBadge' in item && item.pluginUpdateBadge && item.pluginUpdateBadge > 0)) && (
                          <div className="ml-2 flex shrink-0 items-center gap-1">
                            {item.badge && item.badge > 0 && (
                              <span className="flex h-6 shrink-0 items-center gap-1 rounded-sm border border-destructive/20 bg-destructive/10 px-1.5 text-xs font-semibold text-destructive">
                                <AlertTriangle className="h-3 w-3 text-destructive" />
                                {item.badge}
                              </span>
                            )}
                            {'pluginUpdateBadge' in item && item.pluginUpdateBadge && item.pluginUpdateBadge > 0 && (
                              <span className="flex h-6 shrink-0 items-center gap-1 rounded-sm border border-amber-500/25 bg-amber-500/15 px-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                                <ArrowCircleUp className="h-3 w-3" />
                                {item.pluginUpdateBadge}
                              </span>
                            )}
                          </div>
                        )}
                        {isCollapsed && 'pluginUpdateBadge' in item && item.pluginUpdateBadge && item.pluginUpdateBadge > 0 && (
                          <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-amber-500 border border-sidebar-background" />
                        )}
                      </NavLink>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {!isCollapsed && <div className={sidebarSeparator} />}

        {/* SIEM Section */}
        <SidebarGroup className={cn(sidebarGroupPadding(isCollapsed), 'pt-1 pb-2')}>
          <SidebarGroupContent>
            <SidebarMenu className="space-y-0.5">
              {siemItems.map(item => {
                const itemIsActive = isRouteActive(item.url);

                return (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton asChild isActive={itemIsActive} className={menuButtonClassName}>
                      <NavLink to={item.url} title={isCollapsed ? item.title : undefined}>
                        <item.icon className={sidebarIcon} />
                        {!isCollapsed && <span className="truncate transition-opacity duration-300 animate-fade-in">{item.title}</span>}
                      </NavLink>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}

              {/* Registered Domains - collapsed: show avatars only */}
              {isCollapsed && registeredDomains.length > 0 && (
                <div className="flex flex-col items-center gap-1 mt-1">
                  {registeredDomains.map(domain => {
                    const domainIsActive = isRouteActive(domain.url);
                    const hasUnread = domain.securityCount > 0 || domain.infoCount > 0;
                    return (
                      <NavLink
                        key={domain.domain}
                        to={domain.url}
                        title={`${domain.name}${hasUnread ? ` (${domain.securityCount + domain.infoCount} ${t('sidebar.new_alerts')})` : ''}`}
                        className={cn('relative flex h-9 w-9 items-center justify-center rounded-md transition-colors duration-150 hover:bg-muted', domainIsActive && 'bg-primary-soft')}
                      >
                        <Avatar className="h-6 w-6 ring-1 ring-border/40">
                          <AvatarImage src={domain.avatarUrl || ""} alt={domain.name} />
                          <AvatarFallback className="text-[8px] font-bold bg-primary/15 text-primary">
                            {domain.initials}
                          </AvatarFallback>
                        </Avatar>
                        {hasUnread && (
                          <span className="absolute -top-0.5 -right-0.5 h-3 w-3 rounded-full bg-destructive border-2 border-sidebar-background" />
                        )}
                      </NavLink>
                    );
                  })}
                </div>
              )}

              {/* Registered Domains - expanded */}
              {!isCollapsed && registeredDomains.length > 0 && (
                <SidebarMenuSub className="mt-1 mr-0 px-1.5 animate-fade-in">
                  {registeredDomains.map(domain => {
                    const domainIsActive = isRouteActive(domain.url);

                    return (
                      <SidebarMenuSubItem key={domain.domain}>
                        <SidebarMenuSubButton asChild isActive={domainIsActive} className={sidebarSubItem}>
                          <NavLink to={domain.url} className="flex items-center justify-between gap-2 w-full">
                            <div className="flex items-center gap-2 min-w-0">
                              <Avatar className="h-[18px] w-[18px] flex-shrink-0 rounded">
                                <AvatarImage src={domain.avatarUrl || ""} alt={domain.name} />
                                <AvatarFallback className="rounded bg-primary/15 text-[8px] font-medium text-primary">
                                  {domain.initials}
                                </AvatarFallback>
                              </Avatar>
                              <span className="truncate text-sm">{domain.name}</span>
                            </div>
                            {(domain.securityCount > 0 || domain.infoCount > 0) && (
                              <div className="flex items-center gap-1 ml-auto">
                                {domain.securityCount > 0 && (
                                  <DismissableBadge
                                    variant="security"
                                    count={domain.securityCount}
                                    onDismiss={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      dismissBadge(`${domain.id}_security`, domain.rawSecurityCount);
                                    }}
                                  />
                                )}
                                {domain.infoCount > 0 && (
                                  <DismissableBadge
                                    variant="info"
                                    count={domain.infoCount}
                                    onDismiss={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      dismissBadge(`${domain.id}_info`, domain.rawInfoCount);
                                    }}
                                  />
                                )}
                              </div>
                            )}
                          </NavLink>
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    );
                  })}
                </SidebarMenuSub>
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <div className="flex-1" />
      </SidebarContent>
      <SidebarResizeHandle label={t('sidebar.resize')} />
    </Sidebar>
  );
}
