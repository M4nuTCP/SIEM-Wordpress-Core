import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import {
  CheckCircle,
  CircleNotch,
  ClipboardText,
  Copy,
  PlayCircle,
  ShieldCheck,
  X,
  XCircle,
} from "@phosphor-icons/react";
import { useToast } from "@/hooks/use-toast";
import {
  BulkPairingAttempt,
  BulkPairingBatch,
  createBulkPairing,
  listBulkPairing,
  revokeBulkPairing,
} from "@/utils/bulkPairing";
import {
  buildDetectionCommand,
  buildInstallCommand,
  buildPrecheckCommand,
  parsePrecheckOkConfigs,
  sanitizeDetectedConfigs,
} from "@/utils/bulkPairingScript";
import { ENV_CONFIG } from "@/config/environment";
import { useLanguage } from "@/contexts/LanguageContext";
import { TemplateSelector } from "@/components/domains/TemplateSelector";

interface BulkPairingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Same ceiling as the bulk-pairing function. */
const MAX_SITES_PER_KEY = 5000;

type WizardStep = "detect" | "select" | "precheck" | "install";

export function BulkPairingDialog({
  open,
  onOpenChange,
}: BulkPairingDialogProps) {
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [pairingKey, setPairingKey] = useState("");
  const [detectOutput, setDetectOutput] = useState("");
  const [precheckOutput, setPrecheckOutput] = useState("");
  const [selectedConfigs, setSelectedConfigs] = useState<string[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const [finishAttempts, setFinishAttempts] = useState<BulkPairingAttempt[]>([]);
  const [wizardStep, setWizardStep] = useState<WizardStep>("detect");
  const [batches, setBatches] = useState<BulkPairingBatch[]>([]);
  const [attempts, setAttempts] = useState<BulkPairingAttempt[]>([]);
  const { toast } = useToast();
  const { t } = useLanguage();

  const activeBatch =
    batches.find(
      (batch) =>
        batch.status === "active" &&
        new Date(batch.expires_at).getTime() > Date.now(),
    );
  const activeAttempts = useMemo(
    () => attempts.filter((attempt) => attempt.batch_id === activeBatch?.id),
    [attempts, activeBatch?.id],
  );

  const connected = activeAttempts.filter(
    (attempt) => attempt.status === "connected",
  ).length;
  const errors = activeAttempts.filter(
    (attempt) => attempt.status === "error",
  ).length;
  const skipped = activeAttempts.filter(
    (attempt) => attempt.status === "skipped",
  ).length;
  const processed = connected + errors + skipped;
  const progress = activeBatch
    ? Math.min(100, Math.round((processed / activeBatch.max_sites) * 100))
    : 0;
  const commandPairingKey = pairingKey || "siemwp_pair_xxxxxxxxx";
  const sanitizedDetection = useMemo(
    () => sanitizeDetectedConfigs(detectOutput),
    [detectOutput],
  );
  const detectedConfigs = sanitizedDetection.configs;
  const precheckOkConfigs = useMemo(
    () => parsePrecheckOkConfigs(precheckOutput, selectedConfigs),
    [precheckOutput, selectedConfigs],
  );
  const detectionCommand = useMemo(
    () => buildDetectionCommand(),
    [],
  );
  const precheckCommand = useMemo(
    () => buildPrecheckCommand(selectedConfigs),
    [selectedConfigs],
  );
  const installCommand = useMemo(
    () =>
      buildInstallCommand({
        pairingKey: commandPairingKey,
        backendUrl: ENV_CONFIG.EDGE_FUNCTIONS_URL,
        zipUrl: ENV_CONFIG.PLUGIN.ZIP_URL,
        zipSha256Url: ENV_CONFIG.PLUGIN.ZIP_SHA256_URL,
        configs: precheckOkConfigs,
      }),
    [commandPairingKey, precheckOkConfigs],
  );
  const wizardSteps: WizardStep[] = ["detect", "select", "precheck", "install"];
  const currentStepIndex = wizardSteps.indexOf(wizardStep) + 1;
  const totalSteps = wizardSteps.length;
  const goNext = () => {
    const nextStep = wizardSteps[wizardSteps.indexOf(wizardStep) + 1];
    if (nextStep) setWizardStep(nextStep);
  };
  const goBack = () => {
    const previousStep = wizardSteps[wizardSteps.indexOf(wizardStep) - 1];
    if (previousStep) setWizardStep(previousStep);
  };

  const toggleSelectedConfig = (config: string) => {
    setSelectedConfigs((current) => {
      if (current.includes(config)) {
        return current.filter((item) => item !== config);
      }
      if (current.length >= MAX_SITES_PER_KEY) return current;
      return [...current, config];
    });
  };

  const load = async () => {
    setLoading(true);
    try {
      const data = await listBulkPairing();
      setBatches(data.batches);
      setAttempts(data.attempts);
    } catch (error: any) {
      toast({
        title: t('dom.bulk_load_error'),
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSelectedConfigs((current) => {
      const stillDetected = current.filter((config) =>
        detectedConfigs.includes(config),
      );
      if (stillDetected.length > 0) {
        return stillDetected.slice(0, MAX_SITES_PER_KEY);
      }
      return detectedConfigs.slice(0, MAX_SITES_PER_KEY);
    });
  }, [detectedConfigs]);

  useEffect(() => {
    if (!open) return;
    load();
    const timer = window.setInterval(load, wizardStep === "install" ? 3000 : 7000);
    return () => window.clearInterval(timer);
  }, [open, wizardStep]);

  useEffect(() => {
    if (open || activeBatch?.status !== "active") return;
    const batchId = activeBatch.id;
    revokeBulkPairing(batchId)
      .then(() => {
        setPairingKey("");
        setBatches((current) =>
          current.map((batch) =>
            batch.id === batchId ? { ...batch, status: "revoked" } : batch,
          ),
        );
      })
      .catch(() => undefined);
  }, [open, activeBatch?.id, activeBatch?.status]);

  const handleCreate = async () => {
    setCreating(true);
    try {
      const result = await createBulkPairing({
        name: t('dom.bulk_batch_name'),
        max_sites: Math.max(1, precheckOkConfigs.length || selectedConfigs.length),
        expires_in_hours: 24,
        allowed_domains: [],
        template_id: selectedTemplateId,
      });
      setPairingKey(result.pairing_key);
      setWizardStep("install");
      await load();
      toast({
        title: t('dom.bulk_key_created'),
        description: result.capacity
          ? t('dom.bulk_key_limited', { sites: result.capacity.max_sites })
          : t('dom.bulk_key_once'),
      });
    } catch (error: any) {
      toast({
        title: t('dom.bulk_key_error'),
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (batchId: string) => {
    try {
      await revokeBulkPairing(batchId);
      setPairingKey("");
      await load();
      toast({
        title: t('dom.bulk_key_revoked'),
        description: t('dom.bulk_key_revoked_desc'),
      });
    } catch (error: any) {
      toast({
        title: t('dom.bulk_revoke_error'),
        description: error.message,
        variant: "destructive",
      });
    }
  };

  const handleFinish = async () => {
    setFinishAttempts(activeAttempts);
    if (activeBatch?.status === "active") {
      await handleRevoke(activeBatch.id);
    }
    setFinished(true);
  };

  const copy = async (value: string) => {
    await navigator.clipboard.writeText(value);
    toast({ title: t('onb.copied_title') });
  };

  if (!open) return null;

  return (
    <>
    <Card className="overflow-hidden border-primary/20">
      <CardHeader className="border-b bg-muted/20">
        <div className="flex items-start justify-between gap-4">
          <div>
            <CardTitle className="flex items-center gap-2 text-xl">
              <ShieldCheck className="h-5 w-5 text-primary" />
              {t('dom.bulk_title')}
            </CardTitle>
          </div>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            <X className="mr-2 h-4 w-4" />
            {t('dom.bulk_close')}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-5 p-6">
        <Progress value={(currentStepIndex / totalSteps) * 100} />

        {wizardStep === "detect" && (
          <StepShell
            title={t('dom.bulk_detect_title')}
            description={t('dom.bulk_detect_desc')}
          >
            <CommandBlock
              title={t('dom.bulk_detect_cmd')}
              value={detectionCommand}
              onCopy={copy}
            />
            <div className="space-y-2">
              <Label>{t('dom.bulk_detect_paste')}</Label>
              <Textarea
                value={detectOutput}
                onChange={(event) => setDetectOutput(event.target.value)}
                placeholder={"Detected 2 WordPress installations\n/home/demo1/public_html/wp-config.php\n/home/demo2/public_html/wp-config.php"}
                rows={6}
              />
              <p className="text-xs text-muted-foreground">
                {t('dom.bulk_detected_count', { found: detectedConfigs.length })}
              </p>
              {(sanitizedDetection.ignoredCount > 0 ||
                sanitizedDetection.unsafeCount > 0) && (
                <div className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  <p className="font-medium">{t('dom.bulk_sanitized')}</p>
                  <ul className="mt-1 list-disc space-y-1 pl-4">
                    {sanitizedDetection.ignoredCount > 0 && (
                      <li>
                        {t('dom.bulk_ignored_lines', { lines: sanitizedDetection.ignoredCount })}
                      </li>
                    )}
                    {sanitizedDetection.unsafeCount > 0 && (
                      <li>
                        {t('dom.bulk_unsafe_paths', { paths: sanitizedDetection.unsafeCount })}
                      </li>
                    )}
                  </ul>
                </div>
              )}
            </div>

            <WizardActions>
              <Button variant="outline" onClick={goBack}>
                {t('onb.back')}
              </Button>
              <Button
                onClick={goNext}
                disabled={detectedConfigs.length === 0}
                className="bg-primary hover:bg-primary-hover text-white"
              >
                {t('onb.next')}
              </Button>
            </WizardActions>
          </StepShell>
        )}

        {wizardStep === "select" && (
          <StepShell
            title={t('dom.bulk_select_title')}
            description={t('dom.bulk_select_desc')}
          >
            <div className="flex flex-col gap-3 rounded border bg-muted/20 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm">
                <p className="font-medium">
                  {t('dom.bulk_selected_count', { selected: selectedConfigs.length, total: detectedConfigs.length })}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedConfigs(detectedConfigs.slice(0, MAX_SITES_PER_KEY))}
                >
                  {t('dom.bulk_select_available')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedConfigs([])}
                >
                  {t('dom.bulk_clear')}
                </Button>
              </div>
            </div>

            <div className="max-h-80 space-y-2 overflow-auto rounded border p-2">
              {detectedConfigs.map((config) => {
                const checked = selectedConfigs.includes(config);
                const disabled = !checked && selectedConfigs.length >= MAX_SITES_PER_KEY;
                return (
                  <label
                    key={config}
                    className={
                      "flex items-start gap-3 rounded px-3 py-2 text-sm " +
                      (disabled ? "opacity-50" : "hover:bg-muted/50")
                    }
                  >
                    <Checkbox
                      checked={checked}
                      disabled={disabled}
                      onCheckedChange={() => toggleSelectedConfig(config)}
                    />
                    <span className="min-w-0 break-all">{config}</span>
                  </label>
                );
              })}
            </div>

            {detectedConfigs.length > MAX_SITES_PER_KEY && (
              <div className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                {t('dom.bulk_too_many', { max: MAX_SITES_PER_KEY })}
              </div>
            )}

            <div className="space-y-3 rounded border bg-muted/10 p-4">
              <div>
                <p className="text-sm font-semibold">{t('dom.bulk_template_title')}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('dom.bulk_template_desc')}
                </p>
              </div>
              <TemplateSelector
                selectedTemplateId={selectedTemplateId}
                onSelect={setSelectedTemplateId}
              />
            </div>

            <WizardActions>
              <Button variant="outline" onClick={goBack}>
                {t('onb.back')}
              </Button>
              <Button
                onClick={goNext}
                disabled={selectedConfigs.length === 0}
                className="bg-primary hover:bg-primary-hover text-white"
              >
                {t('onb.next')}
              </Button>
            </WizardActions>
          </StepShell>
        )}

        {wizardStep === "precheck" && (
          <StepShell
            title={t('dom.bulk_precheck_title')}
            description={t('dom.bulk_precheck_desc')}
          >
            <CommandBlock
              title={t('dom.bulk_precheck_cmd')}
              value={precheckCommand}
              onCopy={copy}
            />
            <div className="space-y-2">
              <Label>{t('dom.bulk_precheck_paste')}</Label>
              <Textarea
                value={precheckOutput}
                onChange={(event) => setPrecheckOutput(event.target.value)}
                placeholder={"[SIEM WordPress precheck] /home/demo1/public_html\n[OK] Valid WordPress: /home/demo1/public_html"}
                rows={7}
              />
              <p className="text-xs text-muted-foreground">
                {t('dom.bulk_valid_count', { valid: precheckOkConfigs.length, total: selectedConfigs.length })}
              </p>
              {precheckOutput.trim() && precheckOkConfigs.length === 0 && (
                <div className="rounded border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                  {t('dom.bulk_no_valid')}
                </div>
              )}
            </div>

            <WizardActions>
              <Button variant="outline" onClick={goBack}>
                {t('onb.back')}
              </Button>
              <Button
                onClick={goNext}
                disabled={precheckOkConfigs.length === 0}
                className="bg-primary hover:bg-primary-hover text-white"
              >
                {t('onb.next')}
              </Button>
            </WizardActions>
          </StepShell>
        )}

        {wizardStep === "install" && (
          <StepShell
            title={t('dom.bulk_install_title')}
            description={t('dom.bulk_install_desc')}
          >
            <>
              <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_430px]">
              <div className="min-w-0 space-y-4">
                <div className="rounded border bg-muted/20 p-4">
                  <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">{t('dom.bulk_step_key')}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t('dom.bulk_step_key_desc')}
                      </p>
                    </div>
                    <Button
                      onClick={handleCreate}
                      disabled={creating}
                      className="bg-primary hover:bg-primary-hover text-white"
                    >
                      {creating ? (
                        <CircleNotch className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <PlayCircle className="mr-2 h-4 w-4" />
                      )}
                      {pairingKey ? t('dom.bulk_regenerate_key') : t('dom.bulk_generate_key')}
                    </Button>
                  </div>

                  {pairingKey && (
                    <div className="mt-4 flex flex-col gap-2 rounded border border-primary/30 bg-primary/5 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <code className="min-w-0 break-all rounded bg-background px-3 py-2 text-sm">
                        {pairingKey}
                      </code>
                      <Button variant="outline" size="sm" onClick={() => copy(pairingKey)}>
                        <Copy className="mr-2 h-4 w-4" />
                        {t('dom.bulk_copy_key')}
                      </Button>
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  <div>
                    <p className="text-sm font-semibold">{t('dom.bulk_step_run')}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t('dom.bulk_step_run_desc')}
                    </p>
                  </div>

                  {pairingKey ? (
                    <CommandBlock
                      title={t('dom.bulk_install_cmd')}
                      value={installCommand}
                      onCopy={copy}
                    />
                  ) : (
                    <div className="rounded border border-dashed bg-muted/10 p-6 text-sm text-muted-foreground">
                      {t('dom.bulk_needs_key')}
                    </div>
                  )}
                </div>

                {errors > 0 && activeBatch?.status === "active" && (
                  <CommandBlock
                    title={t('dom.bulk_retry')}
                    value={installCommand}
                    onCopy={copy}
                    disabled={!pairingKey}
                  />
                )}
              </div>

              <BulkProgressPanel
                activeBatch={activeBatch}
                activeAttempts={activeAttempts}
                connected={connected}
                errors={errors}
                skipped={skipped}
                progress={progress}
                onRevoke={handleRevoke}
              />
            </div>

            <WizardActions>
              <Button variant="outline" onClick={goBack}>
                {t('onb.back')}
              </Button>
              <Button
                onClick={handleFinish}
                disabled={!activeBatch}
                className="bg-primary hover:bg-primary-hover text-white"
              >
                {t('dom.bulk_finish')}
              </Button>
            </WizardActions>
            </>
          </StepShell>
        )}

      </CardContent>
    </Card>
    <Dialog open={finished} onOpenChange={(isOpen) => {
      if (!isOpen) onOpenChange(false);
    }}>
      <DialogContent className="max-w-3xl">
        <FinishSummary
          attempts={finishAttempts}
          onAccept={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
    </>
  );
}

function StepShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div>
        <h3 className="text-lg font-semibold">{title}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  );
}

function FinishSummary({
  attempts,
  onAccept,
}: {
  attempts: BulkPairingAttempt[];
  onAccept: () => void;
}) {
  const { t } = useLanguage();
  const visibleAttempts = attempts.filter(
    (attempt, index, list) =>
      list.findIndex((item) => item.domain === attempt.domain) === index,
  );

  return (
    <div className="mx-auto max-w-3xl space-y-4 rounded border bg-muted/10 p-5">
      <div>
        <h4 className="text-base font-semibold">{t('dom.bulk_done_title')}</h4>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('dom.bulk_done_desc')}
        </p>
      </div>

      <div className="max-h-80 space-y-2 overflow-auto rounded border bg-background p-2">
        {visibleAttempts.length > 0 ? (
          visibleAttempts.map((attempt) => (
            <div
              key={attempt.id}
              className="flex items-center justify-between gap-3 rounded px-3 py-2"
            >
              <div className="flex min-w-0 items-center gap-2">
                <img
                  src={faviconUrl(attempt.domain)}
                  alt=""
                  className="h-5 w-5 shrink-0 rounded-sm bg-muted"
                  onError={(event) => {
                    event.currentTarget.style.display = "none";
                  }}
                />
                <span className="truncate text-sm font-medium">
                  {attempt.domain}
                </span>
              </div>
              <AttemptBadge attempt={attempt} />
            </div>
          ))
        ) : (
          <p className="p-3 text-sm text-muted-foreground">
            {t('dom.bulk_done_empty')}
          </p>
        )}
      </div>

      <div className="flex justify-end">
        <Button className="bg-primary hover:bg-primary-hover text-white" onClick={onAccept}>
          {t('dom.bulk_accept')}
        </Button>
      </div>
    </div>
  );
}

function WizardActions({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end">
      {children}
    </div>
  );
}

function CommandBlock({
  title,
  value,
  onCopy,
  disabled = false,
}: {
  title: string;
  value: string;
  onCopy: (value: string) => void;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <Card className="h-full">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <div>
          <CardTitle className="text-sm">{title}</CardTitle>
          {disabled && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t('dom.bulk_needs_key')}
            </p>
          )}
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => onCopy(value)}
        >
          <ClipboardText className="mr-2 h-4 w-4" />
          {t('dom.bulk_copy')}
        </Button>
      </CardHeader>
      <CardContent>
        <pre className="max-h-72 overflow-auto rounded bg-zinc-950 p-4 text-xs leading-relaxed text-zinc-50">
          {value}
        </pre>
      </CardContent>
    </Card>
  );
}

function BulkProgressPanel({
  activeBatch,
  activeAttempts,
  connected,
  errors,
  skipped,
  progress,
  onRevoke,
}: {
  activeBatch?: BulkPairingBatch;
  activeAttempts: BulkPairingAttempt[];
  connected: number;
  errors: number;
  skipped: number;
  progress: number;
  onRevoke: (batchId: string) => void;
}) {
  const { t, language } = useLanguage();
  return (
    <Card className="h-fit lg:sticky lg:top-4">
      <CardContent className="space-y-4 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="whitespace-nowrap font-semibold">
                {activeBatch?.name || t('dom.bulk_batch_name')}
              </h3>
              {activeBatch && (
                <Badge
                  variant={activeBatch.status === "active" ? "default" : "secondary"}
                >
                  {t(`dom.bulk_status_${activeBatch.status}`)}
                </Badge>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {activeBatch
                ? t('dom.bulk_key_info', {
                    key: activeBatch.key_preview,
                    date: new Date(activeBatch.expires_at).toLocaleString(language),
                  })
                : ""}
            </p>
          </div>
        </div>

        <Progress value={progress} />
        <div className="grid grid-cols-4 gap-2">
          <Metric label={t('dom.bulk_m_connected')} value={connected} tone="ok" />
          <Metric label={t('dom.bulk_m_errors')} value={errors} tone="bad" />
          <Metric label={t('dom.bulk_m_skipped')} value={skipped} tone="muted" />
          <Metric label={t('dom.bulk_m_limit')} value={activeBatch?.max_sites || 0} tone="muted" />
        </div>

        {!activeBatch ? (
          <div className="rounded border border-dashed bg-muted/30 p-3 text-sm text-muted-foreground">
            {t('dom.bulk_track_needs_key')}
          </div>
        ) : activeAttempts.length === 0 ? (
          <div className="rounded border border-dashed bg-muted/30 p-3 text-sm text-muted-foreground">
            {t('dom.bulk_waiting')}
          </div>
        ) : (
          <div className="max-h-96 space-y-2 overflow-auto pr-1">
            {activeAttempts.map((attempt) => (
              <div
                key={attempt.id}
                className="flex items-center justify-between gap-3 rounded border bg-card px-3 py-2"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <img
                    src={faviconUrl(attempt.domain)}
                    alt=""
                    className="h-5 w-5 shrink-0 rounded-sm bg-muted"
                    onError={(event) => {
                      event.currentTarget.style.display = "none";
                    }}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{attempt.domain}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {attempt.message || attempt.error_code || t('dom.bulk_no_detail')}
                    </p>
                  </div>
                </div>
                <AttemptBadge attempt={attempt} />
              </div>
            ))}
          </div>
        )}

        {activeBatch?.status === "active" && (
          <Button
            variant="outline"
            size="sm"
            className="w-full"
            onClick={() => onRevoke(activeBatch.id)}
          >
            {t('dom.bulk_revoke')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function faviconUrl(domain: string) {
  const normalized = domain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  return "https://" + normalized + "/favicon.ico";
}

function isAlreadyLinkedAttempt(attempt: BulkPairingAttempt) {
  return (
    attempt.error_code === "already_linked" ||
    attempt.metadata?.already_linked === true ||
    /ya estaba enlazada|ya estaba conectado|already/i.test(attempt.message || "")
  );
}

function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "ok" | "bad" | "muted";
}) {
  const color =
    tone === "ok"
      ? "text-emerald-600"
      : tone === "bad"
        ? "text-red-600"
        : "text-foreground";
  return (
    <div className="rounded border bg-background p-3">
      <p className={"text-2xl font-semibold " + color}>{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

function AttemptBadge({ attempt }: { attempt: BulkPairingAttempt }) {
  const { t } = useLanguage();
  if (isAlreadyLinkedAttempt(attempt)) {
    return (
      <Badge className="shrink-0 gap-1 border-amber-200 bg-amber-100 text-amber-800 hover:bg-amber-100">
        {t('dom.bulk_b_linked')}
      </Badge>
    );
  }
  if (attempt.status === "connected") {
    return (
      <Badge className="shrink-0 gap-1 bg-emerald-600">
        <CheckCircle className="h-3 w-3" />
        {t('dom.bulk_b_connected')}
      </Badge>
    );
  }
  if (attempt.status === "error") {
    return (
      <Badge variant="destructive" className="shrink-0 gap-1">
        <XCircle className="h-3 w-3" />
        Error
      </Badge>
    );
  }
  return <Badge variant="secondary" className="shrink-0">{t('dom.bulk_b_skipped')}</Badge>;
}
