import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { CircleNotch as Loader2 } from "@phosphor-icons/react";
import { ENV_CONFIG } from "@/config/environment";
import { useLanguage } from "@/contexts/LanguageContext";

type PluginVersionConfig = {
  version: string;
  message: string;
};

function parseConfigValue(value?: string | null): PluginVersionConfig {
  if (!value) return { version: "", message: "" };

  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object") {
      return {
        version: typeof parsed.version === "string" ? parsed.version : "",
        message: typeof parsed.message === "string" ? parsed.message : "",
      };
    }
  } catch {
    return { version: value, message: "" };
  }

  return { version: "", message: "" };
}

export default function PluginVersionSettings() {
  const [version, setVersion] = useState("");
  const [message, setMessage] = useState("");
  const [isDirty, setIsDirty] = useState(false);
  const { toast } = useToast();
  const { t } = useLanguage();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ["admin-plugin-version-config"],
    queryFn: async () => {
      const { adminDataClient } = await import("@/utils/adminDataClient");
      const res = await adminDataClient.getPluginVersionConfig();
      return parseConfigValue(res.data?.config_value);
    },
  });

  useEffect(() => {
    if (!data || isDirty) return;
    setVersion(data.version);
    setMessage(data.message);
  }, [data, isDirty]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const { adminDataClient } = await import("@/utils/adminDataClient");
      return adminDataClient.setPluginVersionConfig({ version: version.trim(), message: message.trim() });
    },
    onSuccess: () => {
      setIsDirty(false);
      queryClient.invalidateQueries({ queryKey: ["admin-plugin-version-config"] });
      toast({ title: t('adm.plugin.saved'), description: t('adm.plugin.saved_desc') });
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: t('common.error'), description: err.message || t('adm.plugin.save_error') });
    },
  });

  const versionIsValid = /^\d+\.\d+\.\d+$/.test(version.trim());

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold">{t('adm.plugin.title')}</h2>
        <p className="text-sm text-muted-foreground">
          {t('adm.plugin.desc')}{" "}
          <a href={ENV_CONFIG.PLUGIN.DOWNLOAD_URL} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-4 hover:underline">
            {t('adm.plugin.open_releases')}
          </a>
        </p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="min-w-0">
              <CardTitle>{t('adm.plugin.latest')}</CardTitle>
              <CardDescription>
                {t('adm.plugin.latest_desc')}
              </CardDescription>
            </div>
            {data?.version && <Badge variant="outline" className="w-fit">{t('adm.plugin.current', { version: data.version })}</Badge>}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="latestPluginVersion">{t('adm.plugin.version')}</Label>
            <Input
              id="latestPluginVersion"
              placeholder="1.3.0"
              value={version}
              onChange={(event) => {
                setIsDirty(true);
                setVersion(event.target.value);
              }}
              className="w-full sm:max-w-xs font-mono"
              disabled={saveMutation.isPending}
            />
            <p className="text-xs text-muted-foreground">{t('adm.plugin.format')}</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="pluginUpdateMessage">{t('adm.plugin.message')}</Label>
            <Textarea
              id="pluginUpdateMessage"
              placeholder={t('adm.plugin.message_placeholder')}
              value={message}
              onChange={(event) => {
                setIsDirty(true);
                setMessage(event.target.value);
              }}
              rows={4}
              disabled={saveMutation.isPending}
            />
            <p className="text-xs text-muted-foreground">
              {t('adm.plugin.message_help')}
            </p>
          </div>

          <Button
            onClick={() => saveMutation.mutate()}
            disabled={!versionIsValid || saveMutation.isPending}
            className="w-full sm:w-auto"
          >
            {saveMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {t('adm.plugin.save')}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
