import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import siemwpIcon from "@/assets/logo-mark.png";
import { useLanguage } from "@/contexts/LanguageContext";

interface Announcement {
  id: string;
  title: string;
  version: string | null;
  content: string;
  announcement_type: string;
}

export default function UpdateAnnouncementBanner() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const queryClient = useQueryClient();
  const [dismissed, setDismissed] = useState<string[]>([]);

  const { data: announcements } = useQuery({
    queryKey: ["user-announcements", user?.id],
    queryFn: async () => {
      if (!user?.id) return [];

      const { data: allAnnouncements, error: aErr } = await supabase
        .from("update_announcements")
        .select("id, title, version, content, announcement_type")
        .eq("is_active", true)
        .or(`target_user_id.is.null,target_user_id.eq.${user.id}`)
        .order("created_at", { ascending: false });

      if (aErr || !allAnnouncements?.length) return [];

      const { data: dismissals } = await supabase
        .from("announcement_dismissals")
        .select("announcement_id")
        .eq("user_id", user.id);

      const dismissedIds = new Set(dismissals?.map((d) => d.announcement_id) || []);

      return allAnnouncements.filter((a) => !dismissedIds.has(a.id)) as Announcement[];
    },
    enabled: !!user?.id,
    refetchOnWindowFocus: false,
  });

  const dismissMutation = useMutation({
    mutationFn: async (announcementId: string) => {
      const { error } = await supabase
        .from("announcement_dismissals")
        .insert({ announcement_id: announcementId, user_id: user!.id });
      if (error) throw error;
    },
    onSuccess: (_, announcementId) => {
      setDismissed((prev) => [...prev, announcementId]);
      queryClient.invalidateQueries({ queryKey: ["user-announcements"] });
    },
  });

  const visible = announcements?.filter((a) => !dismissed.includes(a.id)) || [];
  if (!visible.length) return null;

  const announcement = visible[0];

  return (
    <Dialog open={true}>
      <DialogContent
        className="sm:max-w-4xl w-[95vw] [&>button]:hidden"
        onPointerDownOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader className="items-center text-center">
          <DialogTitle className="flex items-center justify-center gap-2 text-xl">
            {announcement.title}
            {announcement.version && (
              <Badge variant="secondary" className="text-xs shrink-0">
                v{announcement.version}
              </Badge>
            )}
          </DialogTitle>
        </DialogHeader>
        <DialogDescription asChild>
          <div className="max-h-[60vh] overflow-y-auto rounded-md bg-muted/50 p-6 text-[15px] text-foreground leading-relaxed max-w-none [&_a]:text-primary [&_a]:underline [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mb-3 [&_h1]:mt-2 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:mb-2 [&_h2]:mt-2 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:mb-2 [&_h3]:mt-2 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-3 [&_ul.contains-task-list]:list-none [&_ul.contains-task-list]:pl-0 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-3 [&_li]:mb-1 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:italic [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5">
            <ReactMarkdown
              remarkPlugins={[remarkGfm, remarkBreaks]}
              components={{
                a: ({ href, children }) => (
                  <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
                ),
              }}
            >
              {announcement.content}
            </ReactMarkdown>
          </div>
        </DialogDescription>
        <DialogFooter className="sm:justify-center">
          <Button
            onClick={() => dismissMutation.mutate(announcement.id)}
            disabled={dismissMutation.isPending}
            className="w-full sm:w-auto"
          >
            {t('common.got_it')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}