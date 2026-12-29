import { useCallback, useEffect, useState } from "react";
import { DeviceMobile, CheckCircle, ShieldCheck } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { OtpCodeInput } from "@/components/auth/OtpCodeInput";
import { supabase } from "@/integrations/supabase/client";
import { useLanguage } from "@/contexts/LanguageContext";
import { toast } from "@/hooks/use-toast";

type Status = "loading" | "disabled" | "enrolling" | "enabled";

interface Enrollment {
  factorId: string;
  qrCode: string; // SVG como data URL, lo devuelve Supabase
  secret: string;
}

/**
 * 2FA opcional de la cuenta (TOTP de Supabase Auth). Activar: QR + código de
 * confirmación. Desactivar: confirmación explícita. Los factores a medio
 * configurar se limpian al entrar para no dejar restos.
 */
export function TwoFactorSection() {
  const { t } = useLanguage();
  const [status, setStatus] = useState<Status>("loading");
  const [factorId, setFactorId] = useState<string | null>(null);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDisable, setConfirmDisable] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) {
      setStatus("disabled");
      return;
    }
    const totp = data?.totp ?? [];
    const verified = totp.find((factor) => factor.status === "verified");
    await Promise.all(totp.filter((factor) => factor.status !== "verified").map((factor) => supabase.auth.mfa.unenroll({ factorId: factor.id })));
    setFactorId(verified?.id ?? null);
    setStatus(verified ? "enabled" : "disabled");
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const startEnrollment = async () => {
    setBusy(true);
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "SIEM WordPress" });
    setBusy(false);
    if (error || !data) {
      toast({ title: t("common.error"), description: error?.message ?? t("twofa.enroll_error"), variant: "destructive" });
      return;
    }
    setEnrollment({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
    setCode("");
    setStatus("enrolling");
  };

  const cancelEnrollment = async () => {
    if (enrollment) await supabase.auth.mfa.unenroll({ factorId: enrollment.factorId });
    setEnrollment(null);
    setCode("");
    setStatus("disabled");
  };

  const confirmEnrollment = async (value: string) => {
    if (!enrollment || value.length !== 6 || busy) return;
    setBusy(true);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enrollment.factorId, code: value });
    setBusy(false);
    if (error) {
      setCode("");
      toast({ title: t("twofa.wrong_code_title"), description: t("twofa.wrong_code_desc"), variant: "destructive" });
      return;
    }
    setFactorId(enrollment.factorId);
    setEnrollment(null);
    setStatus("enabled");
    toast({ title: t("twofa.enabled_title"), description: t("twofa.enabled_desc") });
  };

  const disable = async () => {
    if (!factorId) return;
    setBusy(true);
    const { error } = await supabase.auth.mfa.unenroll({ factorId });
    setBusy(false);
    setConfirmDisable(false);
    if (error) {
      toast({ title: t("common.error"), description: error.message, variant: "destructive" });
      return;
    }
    setFactorId(null);
    setStatus("disabled");
    toast({ title: t("twofa.disabled_title"), description: t("twofa.disabled_desc") });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-sm font-medium text-foreground">{t("twofa.title")}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{t("twofa.description")}</p>
        </div>
        {status === "enabled" && (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-success/30 bg-success/10 px-2.5 py-1 text-xs font-medium text-success">
            <CheckCircle weight="fill" className="h-3.5 w-3.5" />
            {t("twofa.status_on")}
          </span>
        )}
      </div>

      {status === "loading" && <p className="text-xs text-muted-foreground">{t("common.loading")}</p>}

      {status === "disabled" && (
        <div className="flex flex-col gap-3 rounded-lg border border-dashed border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <DeviceMobile className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
            <div>
              <p className="text-sm text-foreground">{t("twofa.off_title")}</p>
              <p className="text-xs text-muted-foreground">{t("twofa.off_desc")}</p>
            </div>
          </div>
          <Button size="sm" onClick={startEnrollment} disabled={busy} className="shrink-0">
            {busy ? t("common.loading") : t("twofa.enable")}
          </Button>
        </div>
      )}

      {status === "enrolling" && enrollment && (
        <div className="space-y-5 rounded-lg border border-border p-4">
          <ol className="space-y-1.5 text-sm text-muted-foreground">
            <li className="flex gap-2"><span className="font-semibold text-foreground">1.</span>{t("twofa.step1")}</li>
            <li className="flex gap-2"><span className="font-semibold text-foreground">2.</span>{t("twofa.step2")}</li>
            <li className="flex gap-2"><span className="font-semibold text-foreground">3.</span>{t("twofa.step3")}</li>
          </ol>
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
            <div className="shrink-0 rounded-xl border border-border bg-white p-2">
              <img src={enrollment.qrCode} alt={t("twofa.qr_alt")} width={168} height={168} className="block h-[168px] w-[168px]" />
            </div>
            <div className="min-w-0 flex-1 space-y-4">
              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t("twofa.manual_key")}</p>
                <p className="mt-1 break-all font-mono text-sm text-foreground select-all">{enrollment.secret.replace(/(.{4})/g, "$1 ").trim()}</p>
              </div>
              <div className="space-y-2">
                <Label className="text-xs">{t("twofa.code_label")}</Label>
                <OtpCodeInput value={code} onChange={setCode} onComplete={confirmEnrollment} disabled={busy} autoFocus ariaLabel={t("twofa.code_label")} />
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={cancelEnrollment} disabled={busy}>{t("common.cancel")}</Button>
            <Button type="button" size="sm" onClick={() => confirmEnrollment(code)} disabled={busy || code.length !== 6}>
              {busy ? t("twofa.verifying") : t("twofa.confirm")}
            </Button>
          </div>
        </div>
      )}

      {status === "enabled" && (
        <div className="flex flex-col gap-3 rounded-lg border border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <ShieldCheck weight="fill" className="mt-0.5 h-5 w-5 shrink-0 text-success" />
            <div>
              <p className="text-sm text-foreground">{t("twofa.on_title")}</p>
              <p className="text-xs text-muted-foreground">{t("twofa.on_desc")}</p>
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={() => setConfirmDisable(true)} disabled={busy} className="shrink-0">
            {t("twofa.disable")}
          </Button>
        </div>
      )}

      <AlertDialog open={confirmDisable} onOpenChange={setConfirmDisable}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("twofa.disable_confirm_title")}</AlertDialogTitle>
            <AlertDialogDescription>{t("twofa.disable_confirm_desc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); void disable(); }} disabled={busy} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {busy ? t("common.loading") : t("twofa.disable")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
