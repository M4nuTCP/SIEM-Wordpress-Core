import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Shield, SignOut as LogOut, Buildings as Building2, Globe, Megaphone, Gauge, ChartLine, CaretLineRight as PanelLeftOpen, type Icon } from "@phosphor-icons/react";
import { Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarResizeHandle, SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import {
  sidebarGroupPadding,
  sidebarItem,
  sidebarItemCollapsed,
  sidebarSeparator,
} from "@/components/sidebar-styles";
import { cn } from "@/lib/utils";
import OrganizationTable from "@/components/admin/OrganizationTable";
import SIEMCredentialsManager from "@/components/admin/SIEMCredentialsManager";
import AnnouncementManager from "@/components/admin/AnnouncementManager";
import PluginVersionSettings from "@/components/admin/PluginVersionSettings";
import CapacityPanel from "@/components/admin/CapacityPanel";
import PlatformMetricsPanel from "@/components/admin/PlatformMetricsPanel";
import { useToast } from "@/hooks/use-toast";
import { clearAdminSession } from "@/utils/adminSessionValidator";
import { useLanguage } from "@/contexts/LanguageContext";

type AdminNavItem = { value: string; label: string; icon: Icon };

// Apartados del panel, agrupados por tema.
function useAdminNav(): AdminNavItem[][] {
  const { t } = useLanguage();
  return [
    [
      { value: "metrics", label: t('adm.nav.metrics'), icon: ChartLine },
      { value: "capacity", label: t('adm.nav.capacity'), icon: Gauge },
    ],
    [
      { value: "organizations", label: t('adm.nav.organizations'), icon: Building2 },
      { value: "siem", label: t('adm.nav.domains'), icon: Globe },
    ],
    [
      { value: "announcements", label: t('adm.nav.announcements'), icon: Megaphone },
      { value: "plugin", label: t('adm.nav.plugin'), icon: Shield },
    ],
  ];
}

function AdminSidebar({ groups, activeTab, onSelect }: { groups: AdminNavItem[][]; activeTab: string; onSelect: (value: string) => void }) {
  const { t } = useLanguage();
  const { state, toggleSidebar, isMobile, setOpenMobile } = useSidebar();
  const isCollapsed = state === "collapsed";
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
                <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-primary">Admin</span>
              </>
            )}
          </div>
        </div>

        {groups.map((group, index) => (
          <div key={group[0].value}>
            {index > 0 && !isCollapsed && <div className={sidebarSeparator} />}
            <SidebarGroup className={cn(sidebarGroupPadding(isCollapsed), index === 0 ? 'pt-2 pb-1' : 'py-1')}>
              <SidebarGroupContent>
                <SidebarMenu className="space-y-0.5">
                  {group.map(item => (
                    <SidebarMenuItem key={item.value}>
                      <SidebarMenuButton
                        isActive={activeTab === item.value}
                        className={menuButtonClassName}
                        title={isCollapsed ? item.label : undefined}
                        onClick={() => {
                          onSelect(item.value);
                          if (isMobile) setOpenMobile(false);
                        }}
                      >
                        <item.icon className="h-4 w-4 flex-shrink-0" />
                        {!isCollapsed && <span className="truncate transition-opacity duration-300 animate-fade-in">{item.label}</span>}
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </div>
        ))}

        <div className="flex-1" />
      </SidebarContent>
      <SidebarResizeHandle label={t('sidebar.resize')} />
    </Sidebar>
  );
}

function AdminPanelContent() {
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState("organizations");
  const { toast } = useToast();
  const navigate = useNavigate();
  const navGroups = useAdminNav();
  const activeItem = navGroups.flat().find(item => item.value === activeTab);

  const { data: organizations, isLoading: organizationsLoading, error: organizationsError } = useQuery({
    queryKey: ['organizations'],
    queryFn: async () => {
      const { adminDataClient } = await import('@/utils/adminDataClient');
      const response = await adminDataClient.getOrganizations();
      return response.data;
    },
  });

  const handleLogout = () => {
    clearAdminSession();
    toast({
      title: t('adm.signed_out'),
      description: t('adm.signed_out_desc')
    });
    navigate('/');
  };

  return (
    <div className="min-h-screen flex w-full bg-background">
      <AdminSidebar groups={navGroups} activeTab={activeTab} onSelect={setActiveTab} />

      <main className="flex-1 min-w-0 overflow-auto">
        {/* Top bar */}
        <div className="sticky top-0 z-30 flex justify-between items-center gap-3 px-5 py-3.5 border-b border-border bg-background">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <SidebarTrigger className="md:hidden" />
            <span className="hidden text-muted-foreground sm:inline">{t('adm.panel_title')}</span>
            {activeItem && (
              <>
                <span className="hidden text-muted-foreground/60 sm:inline">/</span>
                <span className="truncate text-foreground">{activeItem.label}</span>
              </>
            )}
          </div>

          <Button onClick={handleLogout} variant="ghost" size="sm" className="shrink-0 text-destructive hover:text-destructive hover:bg-destructive/10">
            <LogOut className="h-4 w-4 mr-2" />
            {t('common.sign_out')}
          </Button>
        </div>

        {/* Content */}
        <div className="px-4 py-6 sm:px-8 sm:py-8">
          <Tabs value={activeTab} onValueChange={setActiveTab}>
            {/* Platform Metrics Tab */}
            <TabsContent value="metrics" className="mt-0">
              <PlatformMetricsPanel />
            </TabsContent>

            {/* Organizations Tab */}
            <TabsContent value="organizations" className="space-y-6 mt-0">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-xl font-semibold">{t('adm.nav.organizations')}</h2>
                </div>
              </div>

              <Card>
                <CardHeader className="pb-4">
                  <CardTitle className="text-base">{t('adm.org_list')}</CardTitle>
                </CardHeader>
                <CardContent>
                  <OrganizationTable organizations={organizations || []} isLoading={organizationsLoading} error={organizationsError as Error | null} />
                </CardContent>
              </Card>
            </TabsContent>

            {/* Registered Domains Tab */}
            <TabsContent value="siem" className="mt-0">
              <SIEMCredentialsManager />
            </TabsContent>

            {/* Announcements Tab */}
            <TabsContent value="announcements" className="mt-0">
              <AnnouncementManager />
            </TabsContent>

            {/* Plugin Version Tab */}
            <TabsContent value="plugin" className="mt-0">
              <PluginVersionSettings />
            </TabsContent>

            {/* Capacity Tab */}
            <TabsContent value="capacity" className="mt-0">
              <CapacityPanel />
            </TabsContent>
          </Tabs>
        </div>
      </main>
    </div>
  );
}

export default function AdminPanel() {
  return (
    <SidebarProvider>
      <AdminPanelContent />
    </SidebarProvider>
  );
}
