import { useState, useEffect, useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Package,
  Palette,
  Globe,
  CheckCircle,
  Clock,
  CaretDown as ChevronDown,
} from "@phosphor-icons/react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/contexts/LanguageContext";
import { ComponentIcon } from "./ComponentIcon";
import { LoadingSpinner } from "@/components/ui/loading-spinner";

interface ComponentInfo {
  slug: string;
  name: string;
  version: string;
  status: "active" | "inactive";
}

interface SiteRow {
  id: string;
  site_id: string;
  plugins: ComponentInfo[];
  themes: ComponentInfo[];
  site: {
    name: string;
    domain: string;
    avatar_url: string | null;
  };
}

interface AggregatedSiteEntry {
  site_id: string;
  site_name: string;
  domain: string;
  avatar_url: string | null;
  version: string;
  status: "active" | "inactive";
}

interface AggregatedComponent {
  slug: string;
  name: string;
  type: "plugin" | "theme";
  versions: string[];
  sites: AggregatedSiteEntry[];
}

interface SystemAggregatedViewProps {
  searchQuery?: string;
}

export function SystemAggregatedView({ searchQuery = "" }: SystemAggregatedViewProps) {
  const [siteRows, setSiteRows] = useState<SiteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeSubTab, setActiveSubTab] = useState<"plugins" | "themes">("plugins");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const { toast } = useToast();
  const { t } = useLanguage();

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        setLoading(true);

        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;

        const { data: userSites } = await supabase
          .from("sites")
          .select("id")
          .eq("user_id", user.id);

        const siteIds = (userSites || []).map((s) => s.id);
        if (siteIds.length === 0) {
          if (!cancelled) setSiteRows([]);
          return;
        }

        const { data: siteInfoData, error } = await supabase
          .from("site_info")
          .select(`
            *,
            sites!site_info_site_id_fkey (
              name,
              domain,
              avatar_url
            )
          `)
          .in("site_id", siteIds)
          .order("last_scan", { ascending: false });

        if (error) throw error;

        const processed = (siteInfoData || []).map((info: any) => ({
          ...info,
          site: info.sites,
        })) as SiteRow[];

        if (!cancelled) setSiteRows(processed);
      } catch (error) {
        console.error("Error loading aggregated system info:", error);
        toast({
          title: t("common.error"),
          description: t("gsys.aggregated_load_error"),
          variant: "destructive",
        });
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [toast, t]);

  const { plugins, themes } = useMemo(() => {
    const aggregate = (key: "plugins" | "themes", type: "plugin" | "theme") => {
      const map = new Map<string, AggregatedComponent>();
      for (const row of siteRows) {
        const items = row[key] || [];
        for (const item of items) {
          if (!item?.slug) continue;
          let agg = map.get(item.slug);
          if (!agg) {
            agg = {
              slug: item.slug,
              name: item.name || item.slug,
              type,
              versions: [],
              sites: [],
            };
            map.set(item.slug, agg);
          }
          if (item.name && item.name !== agg.name) {
            agg.name = item.name;
          }
          if (item.version && !agg.versions.includes(item.version)) {
            agg.versions.push(item.version);
          }
          agg.sites.push({
            site_id: row.site_id,
            site_name: row.site?.name || row.site?.domain || row.site_id,
            domain: row.site?.domain || "",
            avatar_url: row.site?.avatar_url ?? null,
            version: item.version || "—",
            status: item.status,
          });
        }
      }
      const result = Array.from(map.values());
      result.sort((a, b) => b.sites.length - a.sites.length || a.name.localeCompare(b.name));
      return result;
    };
    return {
      plugins: aggregate("plugins", "plugin"),
      themes: aggregate("themes", "theme"),
    };
  }, [siteRows]);

  const filterByQuery = (list: AggregatedComponent[]) => {
    if (!searchQuery) return list;
    const q = searchQuery.toLowerCase();
    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q) ||
        c.sites.some(
          (s) =>
            s.domain.toLowerCase().includes(q) ||
            s.site_name.toLowerCase().includes(q)
        )
    );
  };

  const visiblePlugins = useMemo(() => filterByQuery(plugins), [plugins, searchQuery]);
  const visibleThemes = useMemo(() => filterByQuery(themes), [themes, searchQuery]);

  const toggle = (key: string) => {
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderStatusBadge = (status: "active" | "inactive") => {
    return status === "active" ? (
      <Badge className="bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/25 shadow-sm">
        <CheckCircle className="h-3 w-3 mr-1" />
        {t("gsys.status_active")}
      </Badge>
    ) : (
      <Badge variant="secondary" className="bg-muted/60 text-muted-foreground border border-border/50">
        <Clock className="h-3 w-3 mr-1" />
        {t("gsys.status_inactive")}
      </Badge>
    );
  };

  const renderList = (list: AggregatedComponent[], type: "plugin" | "theme") => {
    if (list.length === 0) {
      const Icon = type === "plugin" ? Package : Palette;
      return (
        <Card>
          <CardContent className="p-8 text-center">
            <Icon className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
            <h3 className="text-base font-semibold mb-1">
              {searchQuery
                ? t("gsys.aggregated_no_results")
                : type === "plugin"
                  ? t("gsys.aggregated_no_plugins")
                  : t("gsys.aggregated_no_themes")}
            </h3>
            {searchQuery && (
              <p className="text-sm text-muted-foreground">
                {t("gsys.aggregated_no_match")}: <span className="font-mono">"{searchQuery}"</span>
              </p>
            )}
          </CardContent>
        </Card>
      );
    }

    return (
      <div className="space-y-2">
        {list.map((comp) => {
          const key = `${comp.type}:${comp.slug}`;
          const isOpen = !!expanded[key];
          const activeCount = comp.sites.filter((s) => s.status === "active").length;
          const inactiveCount = comp.sites.length - activeCount;
          return (
            <Collapsible key={key} open={isOpen} onOpenChange={() => toggle(key)}>
              <Card className="overflow-hidden">
                <CollapsibleTrigger asChild>
                  <div className="px-4 py-3 cursor-pointer hover:bg-muted/40 transition-colors flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-3 min-w-0">
                      <ComponentIcon
                        slug={comp.slug}
                        name={comp.name}
                        type={type}
                        version={type === "theme" ? comp.versions[0] : undefined}
                        size={36}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-medium text-sm truncate" title={comp.name}>
                            {comp.name}
                          </h4>
                          <span className="text-xs text-muted-foreground font-mono">
                            {comp.slug}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 text-xs text-muted-foreground flex-wrap">
                          <span className="flex items-center gap-1">
                            <Globe className="h-3 w-3" />
                            {comp.sites.length}{" "}
                            {comp.sites.length === 1
                              ? t("gsys.aggregated_domain_one")
                              : t("gsys.aggregated_domain_many")}
                          </span>
                          {comp.versions.length > 0 && (
                            <span className="font-mono">
                              {comp.versions.length === 1
                                ? `v${comp.versions[0]}`
                                : `${comp.versions.length} ${t("gsys.aggregated_versions")}`}
                            </span>
                          )}
                          {activeCount > 0 && (
                            <span className="text-emerald-600 dark:text-emerald-400">
                              {activeCount} {t("gsys.status_active").toLowerCase()}
                            </span>
                          )}
                          {inactiveCount > 0 && (
                            <span>
                              {inactiveCount} {t("gsys.status_inactive").toLowerCase()}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <ChevronDown
                      className={cn(
                        "h-4 w-4 text-muted-foreground transition-transform duration-200 shrink-0",
                        isOpen && "rotate-180"
                      )}
                    />
                  </div>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="border-t border-border/40 bg-muted/20">
                    <ul className="divide-y divide-border/40">
                      {comp.sites.map((s, idx) => (
                        <li
                          key={`${s.site_id}-${idx}`}
                          className="flex items-center justify-between gap-3 px-4 py-2.5 flex-wrap"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {s.avatar_url ? (
                              <img
                                src={s.avatar_url}
                                alt={s.site_name}
                                className="h-6 w-6 rounded border border-border/40 object-contain bg-background"
                              />
                            ) : (
                              <div className="h-6 w-6 rounded bg-primary/10 border border-primary/20 flex items-center justify-center">
                                <Globe className="h-3 w-3 text-primary" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="text-sm font-medium truncate" title={s.site_name}>
                                {s.site_name}
                              </p>
                              {s.domain && (
                                <p className="text-xs text-muted-foreground font-mono truncate">
                                  {s.domain}
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Badge variant="outline" className="font-mono text-xs">
                              v{s.version}
                            </Badge>
                            {renderStatusBadge(s.status)}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                </CollapsibleContent>
              </Card>
            </Collapsible>
          );
        })}
      </div>
    );
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="p-6">
          <LoadingSpinner message={t("common.loading")} />
        </CardContent>
      </Card>
    );
  }

  return (
    <Tabs value={activeSubTab} onValueChange={(v) => setActiveSubTab(v as "plugins" | "themes")}>
      <TabsList className="grid w-full grid-cols-2">
        <TabsTrigger value="plugins" className="transition-all duration-300">
          <Package className="h-4 w-4 mr-2" />
          {t("gsys.aggregated_plugins")}
          <Badge variant="secondary" className="ml-2 text-xs font-normal">
            {plugins.length}
          </Badge>
        </TabsTrigger>
        <TabsTrigger value="themes" className="transition-all duration-300">
          <Palette className="h-4 w-4 mr-2" />
          {t("gsys.aggregated_themes")}
          <Badge variant="secondary" className="ml-2 text-xs font-normal">
            {themes.length}
          </Badge>
        </TabsTrigger>
      </TabsList>
      <TabsContent value="plugins" className="mt-4">
        {renderList(visiblePlugins, "plugin")}
      </TabsContent>
      <TabsContent value="themes" className="mt-4">
        {renderList(visibleThemes, "theme")}
      </TabsContent>
    </Tabs>
  );
}
