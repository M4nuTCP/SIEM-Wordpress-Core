import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Plus, Eye, EyeSlash as EyeOff, Users, CaretDown as ChevronDown, CaretUp as ChevronUp, CircleNotch as Loader2, Trash as Trash2, DeviceMobile as MonitorSmartphone, Megaphone } from "@phosphor-icons/react";
import { format } from "date-fns";
import { enUS, es } from "date-fns/locale";
import siemwpIcon from "@/assets/logo-mark.png";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { useLanguage } from "@/contexts/LanguageContext";

interface AnnouncementUser {
  user_id: string;
  full_name: string | null;
  email: string | null;
  is_active: boolean;
  is_demo: boolean;
}

interface AnnouncementStats {
  dismissed: AnnouncementUser[];
  not_dismissed: AnnouncementUser[];
}

interface Announcement {
  id: string;
  title: string;
  version: string | null;
  content: string;
  announcement_type: string;
  is_active: boolean;
  created_at: string;
  published_at: string | null;
  target_user_id: string | null;
  target_user?: AnnouncementUser | null;
  dismissal_count?: number;
  total_users?: number;
}

const emptyForm = () => ({
  title: "",
  version: "",
  content: "",
  announcement_type: "plugin_update",
  audience: "global" as "global" | "individual",
  target_user_id: null as string | null,
});

export default function AnnouncementManager() {
  const { t, language } = useLanguage();
  const dateLocale = language === "es" ? es : enUS;
  const getErrorMessage = (error: unknown) =>
    error instanceof Error ? error.message : t('adm.ann.unexpected_error');
  const [showForm, setShowForm] = useState(false);
  const [userSearch, setUserSearch] = useState("");
  const [expandedStats, setExpandedStats] = useState<string | null>(null);
  const [expandedContent, setExpandedContent] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [livePreview, setLivePreview] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: announcements, isLoading } = useQuery({
    queryKey: ["admin-announcements"],
    queryFn: async () => {
      const { adminDataClient } = await import("@/utils/adminDataClient");
      const res = await adminDataClient.query({ action: "get_announcements" });
      return res.data as Announcement[];
    },
  });

  const { data: users = [], isLoading: usersLoading } = useQuery({
    queryKey: ["admin-announcement-users"],
    queryFn: async () => {
      const { adminDataClient } = await import("@/utils/adminDataClient");
      const res = await adminDataClient.query({ action: "get_users" });
      return (res.data as AnnouncementUser[])
        .filter((user) => user.is_active && !user.is_demo)
        .sort((a, b) => (a.full_name || a.email || "").localeCompare(b.full_name || b.email || "", language));
    },
    enabled: showForm,
  });

  const filteredUsers = users.filter((user) => {
    const search = userSearch.trim().toLocaleLowerCase(language);
    if (!search) return true;
    return [user.full_name, user.email, user.user_id]
      .some((value) => value?.toLocaleLowerCase(language).includes(search));
  });

  const { data: statsData, isLoading: statsLoading } = useQuery({
    queryKey: ["admin-announcement-stats", expandedStats],
    queryFn: async () => {
      if (!expandedStats) return null;
      const { adminDataClient } = await import("@/utils/adminDataClient");
      const res = await adminDataClient.query({ action: "get_announcement_stats", query: { announcement_id: expandedStats } });
      return res.data as AnnouncementStats;
    },
    enabled: !!expandedStats,
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const { adminDataClient } = await import("@/utils/adminDataClient");
      return adminDataClient.query({
        action: "create_announcement",
        query: {
          title: form.title,
          version: form.version,
          content: form.content,
          announcement_type: form.announcement_type,
          target_user_id: form.audience === "individual" ? form.target_user_id : null,
        },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-announcements"] });
      setShowForm(false);
      setForm(emptyForm());
      setUserSearch("");
      toast({
        title: t('adm.ann.created'),
        description: form.audience === "individual"
          ? t('adm.ann.created_private')
          : t('adm.ann.created_all'),
      });
    },
    onError: (error: unknown) => toast({ variant: "destructive", title: t('common.error'), description: getErrorMessage(error) }),
  });

  const deactivateMutation = useMutation({
    mutationFn: async (id: string) => {
      const { adminDataClient } = await import("@/utils/adminDataClient");
      return adminDataClient.query({ action: "deactivate_announcement", query: { announcement_id: id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-announcements"] });
      toast({ title: t('adm.ann.deactivated') });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { adminDataClient } = await import("@/utils/adminDataClient");
      return adminDataClient.query({ action: "delete_announcement", query: { announcement_id: id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-announcements"] });
      toast({ title: t('adm.ann.deleted'), description: t('adm.ann.deleted_desc') });
    },
    onError: (error: unknown) => toast({ variant: "destructive", title: t('common.error'), description: getErrorMessage(error) }),
  });

  const typeLabels: Record<string, string> = {
    plugin_update: t('adm.ann.type_plugin'),
    patch: t('adm.ann.type_patch'),
    general: t('adm.ann.type_general'),
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h2 className="text-2xl font-bold">{t('adm.ann.title')}</h2>
        <Button onClick={() => setShowForm(true)} className="w-full sm:w-auto">
          <Plus className="h-4 w-4 mr-2" />
          {t('adm.ann.new')}
        </Button>
      </div>

      {showForm && (
        <Card className="border-primary">
          <CardHeader>
            <CardTitle>{t('adm.ann.create_title')}</CardTitle>
            <CardDescription>
              {t('adm.ann.create_desc')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>{t('adm.ann.recipients')}</Label>
                <Select
                  value={form.audience}
                  onValueChange={(value: "global" | "individual") => setForm((current) => ({
                    ...current,
                    audience: value,
                    target_user_id: value === "global" ? null : current.target_user_id,
                  }))}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="global">{t('adm.ann.all_users')}</SelectItem>
                    <SelectItem value="individual">{t('adm.ann.one_user')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {form.audience === "individual" && (
                <div className="space-y-2">
                  <Label>{t('adm.orgs.user')}</Label>
                  <Input
                    value={userSearch}
                    onChange={(event) => setUserSearch(event.target.value)}
                    placeholder={t('adm.ann.search_placeholder')}
                    aria-label={t('adm.ann.search_label')}
                    disabled={usersLoading}
                  />
                  <Select
                    value={form.target_user_id || undefined}
                    onValueChange={(target_user_id) => setForm((current) => ({ ...current, target_user_id }))}
                    disabled={usersLoading || users.length === 0}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={usersLoading ? t('adm.ann.loading_users') : t('adm.ann.select_user')} />
                    </SelectTrigger>
                    <SelectContent>
                      {filteredUsers.map((user) => (
                        <SelectItem key={user.user_id} value={user.user_id}>
                          {user.full_name || user.email || user.user_id}
                          {user.full_name && user.email ? ` — ${user.email}` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {!usersLoading && users.length === 0 && (
                    <p className="text-xs text-destructive">{t('adm.ann.no_active_users')}</p>
                  )}
                  {!usersLoading && users.length > 0 && filteredUsers.length === 0 && (
                    <p className="text-xs text-muted-foreground">{t('adm.ann.no_match')}</p>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>{t('adm.ann.field_title')}</Label>
                <Input placeholder={t('adm.ann.title_placeholder')} value={form.title} onChange={e => setForm((current) => ({ ...current, title: e.target.value }))} />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>{t('adm.plugin.version')}</Label>
                  <Input placeholder="2.1.0" value={form.version} onChange={e => setForm((current) => ({ ...current, version: e.target.value }))} />
                </div>
                <div className="space-y-2">
                  <Label>{t('adm.ann.type')}</Label>
                  <Select value={form.announcement_type} onValueChange={v => setForm((current) => ({ ...current, announcement_type: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="plugin_update">{typeLabels.plugin_update}</SelectItem>
                      <SelectItem value="patch">{typeLabels.patch}</SelectItem>
                      <SelectItem value="general">{typeLabels.general}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
            <div className="space-y-2">
              <Label>{t('adm.ann.content')}</Label>
              <Tabs defaultValue="write" className="w-full">
                <TabsList className="mb-2">
                  <TabsTrigger value="write">{t('adm.ann.write')}</TabsTrigger>
                  <TabsTrigger value="preview">{t('adm.ann.preview')}</TabsTrigger>
                </TabsList>
                <TabsContent value="write">
                  <Textarea
                    placeholder={t('adm.ann.content_placeholder')}
                    rows={8}
                    value={form.content}
                    onChange={e => setForm((current) => ({ ...current, content: e.target.value }))}
                    className="font-mono text-sm"
                  />
                </TabsContent>
                <TabsContent value="preview">
                  <div className="min-h-[200px] rounded-md border bg-muted/30 p-4 text-sm text-foreground max-w-none [&_a]:text-primary [&_a]:underline [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mb-3 [&_h1]:mt-2 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:mb-2 [&_h2]:mt-2 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:mb-2 [&_h3]:mt-2 [&_p]:mb-3 [&_p]:leading-relaxed [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-3 [&_ul.contains-task-list]:list-none [&_ul.contains-task-list]:pl-0 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-3 [&_li]:mb-1 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:italic [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5">
                    {form.content ? (
                      <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]}>{form.content}</ReactMarkdown>
                    ) : (
                      <p className="text-muted-foreground italic">{t('adm.ann.preview_empty')}</p>
                    )}
                  </div>
                </TabsContent>
              </Tabs>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <Button
                onClick={() => createMutation.mutate()}
                disabled={
                  !form.title
                  || !form.content
                  || (form.audience === "individual" && !form.target_user_id)
                  || createMutation.isPending
                }
                className="w-full sm:w-auto"
              >
                {createMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                {t('adm.ann.publish')}
              </Button>
              <Button variant="outline" onClick={() => setLivePreview(true)} disabled={!form.title && !form.content} className="w-full sm:w-auto">
                <MonitorSmartphone className="h-4 w-4 mr-2" />
                {t('adm.ann.live_preview')}
              </Button>
              <Button
                variant="outline"
                onClick={() => { setShowForm(false); setForm(emptyForm()); setUserSearch(""); }}
                className="w-full sm:w-auto"
              >
                {t('common.cancel')}
              </Button>
            </div>

            <Dialog open={livePreview} onOpenChange={setLivePreview}>
              <DialogContent className="sm:max-w-4xl w-[95vw]">
                <DialogHeader className="items-center text-center">
                  <DialogTitle className="flex items-center justify-center gap-2 text-xl">
                    {form.title || t('adm.ann.untitled')}
                    {form.version && (
                      <Badge variant="secondary" className="text-xs shrink-0">
                        v{form.version}
                      </Badge>
                    )}
                  </DialogTitle>
                </DialogHeader>
                <DialogDescription asChild>
                  <div className="max-h-[60vh] overflow-y-auto rounded-md bg-muted/50 p-6 text-[15px] text-foreground leading-relaxed max-w-none [&_a]:text-primary [&_a]:underline [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mb-3 [&_h1]:mt-2 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:mb-2 [&_h2]:mt-2 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:mb-2 [&_h3]:mt-2 [&_p]:mb-3 [&_p]:leading-relaxed [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-3 [&_ul.contains-task-list]:list-none [&_ul.contains-task-list]:pl-0 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-3 [&_li]:mb-1 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:italic [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5">
                    {form.content ? (
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm, remarkBreaks]}
                        components={{
                          a: ({ href, children }) => (
                            <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
                          ),
                        }}
                      >
                        {form.content}
                      </ReactMarkdown>
                    ) : (
                      <p className="text-muted-foreground italic">{t('adm.ann.no_content')}</p>
                    )}
                  </div>
                </DialogDescription>
                <DialogFooter className="sm:justify-center">
                  <Button onClick={() => setLivePreview(false)} className="w-full sm:w-auto">
                    {t('common.got_it')}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t('adm.ann.published_title')}</CardTitle>
          <CardDescription>{t('adm.ann.published_desc')}</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <LoadingSpinner size="sm" />
          ) : !announcements?.length ? (
            <p className="text-muted-foreground text-center py-8">{t('adm.ann.empty')}</p>
          ) : (
            <div className="space-y-3">
              {announcements.map(a => (
                <div key={a.id} className="border rounded-lg overflow-hidden">
                  <div
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 cursor-pointer hover:bg-muted/30 transition-colors"
                    onClick={() => setExpandedContent(expandedContent === a.id ? null : a.id)}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <Megaphone className="h-4 w-4 text-muted-foreground shrink-0" />
                      <span className="font-semibold truncate">{a.title}</span>
                      {a.version && <Badge variant="secondary">v{a.version}</Badge>}
                      <Badge variant={a.is_active ? "default" : "outline"}>
                        {a.is_active ? t('common.active') : t('common.inactive')}
                      </Badge>
                      <Badge variant="secondary">{typeLabels[a.announcement_type] || a.announcement_type}</Badge>
                      <Badge variant={a.target_user_id ? "outline" : "secondary"}>
                        {a.target_user_id
                          ? t('adm.ann.only', { user: a.target_user?.full_name || a.target_user?.email || a.target_user_id })
                          : t('adm.ann.all_users')}
                      </Badge>
                      <span className="text-xs text-muted-foreground ml-2 hidden sm:inline">
                        {format(new Date(a.created_at), "d MMM yyyy", { locale: dateLocale })}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0 self-end sm:self-auto">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={(e) => { e.stopPropagation(); setExpandedStats(expandedStats === a.id ? null : a.id); }}
                      >
                        <Users className="h-4 w-4 mr-1" />
                        {a.dismissal_count ?? 0}/{a.total_users ?? 0}
                      </Button>
                      {a.is_active && (
                        <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); deactivateMutation.mutate(a.id); }}>
                          <EyeOff className="h-4 w-4" />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (confirm(t('adm.ann.confirm_delete'))) {
                            deleteMutation.mutate(a.id);
                          }
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                      {expandedContent === a.id ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                    </div>
                  </div>

                  {expandedContent === a.id && (
                    <div className="border-t px-4 pb-4 pt-3 space-y-3">
                      {expandedStats === a.id && (
                        <div className="pb-3 border-b">
                          {statsLoading ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : statsData ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                              <div>
                                <p className="text-sm font-medium text-green-600 mb-1 flex items-center gap-1"><Eye className="h-3 w-3" /> {t('adm.ann.read', { count: statsData.dismissed?.length || 0 })}</p>
                                <div className="space-y-1 max-h-32 overflow-y-auto">
                                  {statsData.dismissed?.map((u) => (
                                    <p key={u.user_id} className="text-xs text-muted-foreground">{u.full_name || u.email || u.user_id}</p>
                                  ))}
                                </div>
                              </div>
                              <div>
                                <p className="text-sm font-medium text-amber-600 mb-1 flex items-center gap-1"><EyeOff className="h-3 w-3" /> {t('adm.ann.unread', { count: statsData.not_dismissed?.length || 0 })}</p>
                                <div className="space-y-1 max-h-32 overflow-y-auto">
                                  {statsData.not_dismissed?.map((u) => (
                                    <p key={u.user_id} className="text-xs text-muted-foreground">{u.full_name || u.email || u.user_id}</p>
                                  ))}
                                </div>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      )}
                      <div className="text-sm text-foreground max-w-none [&_a]:text-primary [&_a]:underline [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mb-3 [&_h1]:mt-2 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:mb-2 [&_h2]:mt-2 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:mb-2 [&_h3]:mt-2 [&_p]:mb-3 [&_p]:leading-relaxed [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-3 [&_ul.contains-task-list]:list-none [&_ul.contains-task-list]:pl-0 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-3 [&_li]:mb-1 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:italic [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5">
                        <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]}>{a.content}</ReactMarkdown>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {t('adm.ann.published_at', { date: format(new Date(a.created_at), "d MMM yyyy, HH:mm", { locale: dateLocale }) })}
                      </p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
