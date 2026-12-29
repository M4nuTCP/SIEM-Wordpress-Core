import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ArrowsClockwise, Plus, Shield, Trash } from "@phosphor-icons/react";
import { useAuth } from "@/hooks/useAuth";
import { useSites } from "@/hooks/useSites";
import { useToast } from "@/hooks/use-toast";
import { useLanguage } from "@/contexts/LanguageContext";
import { supabase } from "@/integrations/supabase/client";
import { normalizeIPAddress } from "@/utils/ipAddress";
import { MitigationService } from "@/services/MitigationService";

type Entry = { ip: string; description: string };
type Ack = { organization_id: string; revision: number };
export function GlobalWhitelistPanel() {
  const { profile, isAdmin } = useAuth();
  const { sites } = useSites();
  const { toast } = useToast();
  const { t, language } = useLanguage();
  const es = language === "es";
  const canEdit = isAdmin;
  const [entries, setEntries] = useState<Entry[]>([]);
  const [revision, setRevision] = useState(0);
  const [acks, setAcks] = useState<Record<string, Ack>>({});
  const [ip, setIP] = useState("");
  const [description, setDescription] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const load = async () => {
    if (!profile?.organization_id) return;
    setLoading(true);
    try {
      const policy = await supabase.from(
        "organization_whitelist_policies",
      ).select("*").eq("organization_id", profile.organization_id)
        .maybeSingle();
      if (policy.error) throw policy.error;
      const value = policy.data as unknown as {
        entries: Entry[];
        revision: number;
      } | null;
      setEntries(value?.entries || []);
      setRevision(Number(value?.revision || 0));
      const state = sites.length
        ? await supabase.from("site_configurations").select(
          "site_id,config_value",
        ).in("site_id", sites.map((s) => s.id)).eq(
          "config_key",
          "organization_whitelist_ack",
        )
        : { data: [], error: null };
      if (state.error) throw state.error;
      setAcks(
        Object.fromEntries(
          (state.data || []).map(
            (row) => [row.site_id, row.config_value as unknown as Ack],
          ),
        ),
      );
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    setEntries([]);
    setRevision(0);
    setAcks({});
    void load();
  }, [profile?.organization_id, sites.length]);
  const synchronize = async () => {
    let offset: number | null = 0;
    while (offset !== null) {
      const result = await supabase.functions.invoke("organization-whitelist", {
        body: { offset },
      });
      if (result.error || !result.data?.success) throw new Error("sync");
      offset = result.data.next_offset;
    }
  };
  const save = async (next: Entry[]) => {
    if (!canEdit || busy) return;
    setBusy(true);
    try {
      const saved = await supabase.rpc("save_organization_whitelist", {
        p_entries: next,
        p_expected_revision: revision,
      });
      if (saved.error) throw saved.error;
      const policy = saved.data as unknown as {
        entries: Entry[];
        revision: number;
      };
      setEntries(policy.entries);
      setRevision(Number(policy.revision));
      setOpen(false);
      setIP("");
      setDescription("");
      toast({
        title: es
          ? "Lista de organización guardada"
          : "Organization whitelist saved",
        description: es
          ? "Se aplicará a todos los sitios actuales y futuros. Comprobando la confirmación de WordPress…"
          : "Applies to all current and future sites. Checking WordPress confirmation…",
      });
      try {
        await synchronize();
      } catch {
        toast({
          title: es ? "Sincronización pendiente" : "Synchronization pending",
          description: es
            ? "La lista está guardada. Los sitios reintentarán al comunicarse con SIEM WordPress."
            : "The list is saved. Sites retry when they contact SIEM WordPress.",
        });
      }
      await unblockAdded(next);
      await load();
    } catch {
      toast({
        title: t("common.error"),
        description: es
          ? "No se guardó el cambio. Recarga la lista y vuelve a intentarlo."
          : "The change was not saved. Reload the list and retry.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };
  // Las IPs recién añadidas que estuvieran bloqueadas en algún sitio de la
  // organización se desbloquean solas.
  const unblockAdded = async (next: Entry[]) => {
    const before = new Set(entries.map((e) => normalizeIPAddress(e.ip)));
    const added = next.map((e) => normalizeIPAddress(e.ip))
      .filter((value) => value && !before.has(value));
    let unblocked = 0;
    let failed = 0;
    for (const value of added) {
      try {
        const result = await MitigationService.unblockWhitelistedIP(
          value,
          sites.map((s) => s.id),
        );
        unblocked += result.unblocked;
        failed += result.failed;
      } catch {
        failed++;
      }
    }
    if (unblocked) {
      toast({
        title: es ? "IP desbloqueada" : "IP unblocked",
        description: es
          ? `Estaba bloqueada en ${unblocked} sitio(s) y se ha desbloqueado.`
          : `It was blocked on ${unblocked} site(s) and has been unblocked.`,
      });
    }
    if (failed) {
      toast({
        title: t("common.error"),
        description: es
          ? "La IP está en la lista blanca, pero no se pudo quitar algún bloqueo. Revísalo en Gestión de IPs."
          : "The IP is whitelisted, but some blocks could not be removed. Check IP Management.",
        variant: "destructive",
      });
    }
  };
  const add = () => {
    const normalized = normalizeIPAddress(ip);
    if (
      !normalized ||
      entries.some((e) => normalizeIPAddress(e.ip) === normalized)
    ) {
      toast({
        title: t("common.error"),
        description: es
          ? "Introduce una IP válida que no esté ya en la lista."
          : "Enter a valid IP that is not already listed.",
        variant: "destructive",
      });
      return;
    }
    void save([...entries, {
      ip: normalized,
      description: description.slice(0, 240),
    }]);
  };
  return (
    <div className="space-y-4">
      <Card className="p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-semibold flex items-center gap-2">
            <Shield className="h-5 w-5 text-primary" />
            {t("gwp.title")}
          </h3>
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={busy || loading}
              onClick={() => void load()}
            >
              <ArrowsClockwise className="mr-2 h-4 w-4" />
              {es ? "Actualizar estado" : "Refresh status"}
            </Button>
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger asChild>
                <Button disabled={!canEdit || busy || loading || error}>
                  <Plus className="mr-2 h-4 w-4" />
                  {t("gwp.add_ip")}
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{t("gwp.add_title")}</DialogTitle>
                  <DialogDescription>
                    {es
                      ? "Esta IP será de confianza en toda la organización, incluidos los sitios que añadas después."
                      : "This IP will be trusted across the organization, including sites added later."}
                  </DialogDescription>
                </DialogHeader>
                <Label htmlFor="org-trusted-ip">{t("gwp.ip_label")}</Label>
                <Input
                  id="org-trusted-ip"
                  value={ip}
                  onChange={(e) => setIP(e.target.value)}
                />
                <Label htmlFor="org-trusted-description">
                  {t("gwp.desc_label")}
                </Label>
                <Input
                  id="org-trusted-description"
                  value={description}
                  maxLength={240}
                  onChange={(e) => setDescription(e.target.value)}
                />
                <Button disabled={busy} onClick={add}>
                  {t("gwp.add_btn")}
                </Button>
              </DialogContent>
            </Dialog>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          {es
            ? "Se hereda automáticamente en todos los sitios. Las excepciones propias de cada dominio se conservan. WordPress debe estar actualizado y confirmar la recepción."
            : "Automatically inherited by all sites. Domain-specific exceptions are preserved. WordPress must be updated and confirm receipt."}
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {es
              ? "No se pudo cargar la lista o sus confirmaciones."
              : "Could not load the list or its confirmations."}
          </p>
        )}
      </Card>
      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("gwp.ip_col")}</TableHead>
              <TableHead>{t("gwp.desc_col")}</TableHead>
              <TableHead>{t("gwp.actions_col")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {entries.map((e) => (
              <TableRow key={e.ip}>
                <TableCell>
                  <code>{e.ip}</code>
                </TableCell>
                <TableCell>{e.description}</TableCell>
                <TableCell>
                  <Button
                    variant="ghost"
                    disabled={!canEdit || busy || error}
                    onClick={() =>
                      void save(entries.filter((v) => v.ip !== e.ip))}
                  >
                    <Trash className="mr-2 h-4 w-4" />
                    {t("gwp.remove")}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {!loading && !entries.length && (
              <TableRow>
                <TableCell colSpan={3}>{t("gwp.no_ips")}</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Card>
      {!!revision && (
        <Card className="p-4 space-y-3">
          <h4 className="font-medium">
            {es ? "Aplicación en los sitios" : "Application to sites"}
          </h4>
          {sites.map((site) => {
            const ack = acks[site.id];
            const confirmed =
              ack?.organization_id === profile?.organization_id &&
              Number(ack?.revision) === revision;
            return (
              <div key={site.id} className="flex justify-between gap-3 text-sm">
                <span className="truncate">{site.name || site.domain}</span>
                <Badge variant={confirmed ? "default" : "secondary"}>
                  {confirmed
                    ? (es
                      ? "Confirmada por WordPress"
                      : "Confirmed by WordPress")
                    : (es
                      ? "Pendiente de confirmación"
                      : "Awaiting confirmation")}
                </Badge>
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
}
