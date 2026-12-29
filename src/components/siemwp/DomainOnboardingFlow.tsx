import { useState, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { cleanDomainDisplay } from '@/utils/domainUtils';
import { ArrowLeft, ArrowRight, ArrowSquareOut as ExternalLink, Copy, CheckCircle, CircleNotch as Loader2, Globe, Shield, Code, Warning as AlertTriangle, Info, X, Pencil, FloppyDisk as Save, FileText, Lightning as Zap, Clock, ArrowsClockwise, DownloadSimple } from "@phosphor-icons/react";
import siemwpLogo from '@/assets/logo-mark.png';
import { DOMAIN_LIMIT_ERROR, useSites } from '@/hooks/useSites';
import { useToast } from '@/hooks/use-toast';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { supabase } from '@/integrations/supabase/client';
import { TemplateSelector } from '@/components/domains/TemplateSelector';
import { DomainLimitDialog } from '@/components/domains/DomainLimitDialog';
import { BackendSettingsFields } from '@/components/siemwp/BackendSettingsFields';
import { ENV_CONFIG } from '@/config/environment';
import { useLanguage } from '@/contexts/LanguageContext';
import { wpAdminUrl } from '@/utils/wpAdminUrl';
import { isLocalDevelopmentUrl } from '@/utils/localDomain';
import { openExternal } from "@/lib/openExternal";

interface DomainOnboardingFlowProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onComplete: () => void;
}

// Status HTTP de una respuesta de error de supabase.functions.invoke, si existe
// (mismo helper que DelegatedLoginButton).
const errorStatus = (error: unknown): number | null => {
  const ctx = (error as { context?: { status?: number } } | null)?.context;
  return typeof ctx?.status === 'number' ? ctx.status : null;
};

// mm:ss para el countdown del enlace de conexión automática.
const formatCountdown = (totalSeconds: number): string => {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
};

// Handoff del linking token al wp-admin del sitio, en el CUERPO de un POST. El
// token no pasa por el JavaScript de esa página: lo recibe PHP en admin_init, lo
// guarda en el servidor y responde con un redirect, de modo que no queda en la
// URL, ni en el historial, ni en el Referer, ni en los logs.
//
// `win` es la pestaña abierta de forma síncrona con el gesto del usuario. Si el
// bloqueador de pop-ups la impidió, se envía un formulario con target="_blank"
// desde el propio panel, que el navegador sí acepta por venir de un gesto.
function postLinkingToken(win: Window | null, action: string, token: string): void {
  const doc = win ? win.document : document;
  if (win && !doc.body) {
    doc.open();
    doc.write('<!doctype html><meta charset="utf-8"><title>SIEM WordPress</title>');
    doc.close();
  }

  const form = doc.createElement('form');
  form.method = 'POST';
  form.action = action;
  form.style.display = 'none';
  if (!win) {
    form.target = '_blank';
    form.setAttribute('rel', 'noopener');
  }

  const addField = (name: string, value: string) => {
    const input = doc.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
  };
  addField('siemwp_link_handoff', '1');
  addField('linking_token', token);

  doc.body.appendChild(form);
  form.submit();
  // El campo con el bearer no debe quedar colgando en ningún DOM.
  window.setTimeout(() => { try { form.remove(); } catch { /* la pestaña ya navegó */ } }, 0);
}

function normalizeWordPressUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed) || /\s/.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    if (!parsed.hostname) return null;
    if (parsed.username || parsed.password) return null;
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

export function DomainOnboardingFlow({ open, onOpenChange, onComplete }: DomainOnboardingFlowProps) {
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({ domain: '' });
  const [createdSite, setCreatedSite] = useState<any>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [siteStatus, setSiteStatus] = useState<'pending' | 'active'>('pending');
  const [showLimitDialog, setShowLimitDialog] = useState(false);
  const [limitMax, setLimitMax] = useState<number | undefined>(undefined);
  const [domainCheck, setDomainCheck] = useState<{
    isChecking: boolean;
    hasError: boolean;
    similarDomains: string[];
  }>({
    isChecking: false,
    hasError: false,
    similarDomains: []
  });
  const [editingDomain, setEditingDomain] = useState(false);
  const [editDomainValue, setEditDomainValue] = useState('');
  const [savingDomain, setSavingDomain] = useState(false);
  const [autoLink, setAutoLink] = useState<{ expiresAt: number } | null>(null);
  const [issuingLink, setIssuingLink] = useState(false);
  const [linkSecondsLeft, setLinkSecondsLeft] = useState(0);

  const { createSite, deleteSite, sites, fetchSites } = useSites();
  const { toast } = useToast();
  const { t } = useLanguage();
  const showLocalDomainWarning = isLocalDevelopmentUrl(formData.domain);

  // Conteo ligero de plantillas (RLS delimita por organización, igual que la
  // query completa de TemplateSelector). Si el usuario no tiene ninguna, el
  // paso 2 no aporta nada y se salta automáticamente.
  const templateCountQuery = useQuery({
    queryKey: ['domain-templates-count'],
    enabled: open,
    queryFn: async () => {
      const { count, error } = await supabase
        .from('domain_templates')
        .select('id', { count: 'exact', head: true });
      if (error) throw error;
      return count ?? 0;
    },
  });
  // Solo se salta con un 0 confirmado; si la query está cargando o falla se
  // mantiene el flujo de 4 pasos.
  const skipTemplateStep = templateCountQuery.data === 0;

  const handleSaveDomain = async () => {
    if (!editDomainValue.trim() || !createdSite) return;
    const normalizedDomain = normalizeWordPressUrl(editDomainValue);
    if (!normalizedDomain) {
      toast({ title: t('onb.invalid_url_title'), description: t('onb.invalid_url_desc'), variant: "destructive" });
      return;
    }
    setSavingDomain(true);
    try {
      const { error } = await supabase
        .from('sites')
        .update({ domain: normalizedDomain })
        .eq('id', createdSite.id);
      if (error) throw error;
      setCreatedSite({ ...createdSite, domain: normalizedDomain });
      setEditingDomain(false);
      fetchSites();
      toast({ title: t('onb.domain_updated_title'), description: t('onb.domain_updated_desc') });
    } catch (err: any) {
      toast({ title: t('common.error'), description: err.message || t('onb.update_error'), variant: "destructive" });
    } finally {
      setSavingDomain(false);
    }
  };

  // Crea el site y avanza al paso "Conecta". Recibe el dominio explícito
  // porque en el salto directo desde el paso 1 el setFormData normalizador aún
  // no se ha aplicado al estado.
  const createSiteAndAdvance = async (domain: string) => {
    try {
      setLoading(true);
      const site = await createSite({
        domain,
        // El nombre se deriva del dominio (el plugin no expone el título del WP
        // en el alta). Es editable luego en Ajustes del dominio.
        name: cleanDomainDisplay(domain),
        environment: 'production',
        template_id: selectedTemplateId || undefined,
      });
      setCreatedSite(site);
      setStep(3);
    } catch (error) {
      console.error('Domain creation error:', error);
      if (error instanceof Error) {
        if (error.name === DOMAIN_LIMIT_ERROR) {
          setLimitMax((error as Error & { details?: { maxDomains?: number } }).details?.maxDomains);
          setShowLimitDialog(true);
        } else if (error.name === 'DOMAIN_ALREADY_EXISTS') {
          const details = (error as Error & { details?: { existingSite?: { name?: string; status?: string } } }).details;
          toast({
            title: t('onb.duplicate_title'),
            description:
            <div className="space-y-2">
              <p>{t('onb.duplicate_prefix')} <strong>{formData.domain}</strong> {t('onb.duplicate_suffix')}</p>
              {details?.existingSite && (
                <div className="text-sm text-muted-foreground">
                  <p>{t('onb.registered_as')} <strong>{details.existingSite.name}</strong></p>
                  <p>{t('onb.status_label')} <strong>{details.existingSite.status}</strong></p>
                </div>
              )}
              <p className="text-sm">{t('onb.duplicate_hint')}</p>
            </div>,
            variant: "destructive",
            duration: 8000
          });
        } else {
          toast({ title: t('onb.create_error_title'), description: error.message || t('common.unknown_error'), variant: "destructive" });
        }
      } else {
        toast({ title: t('common.error'), description: t('onb.create_unknown_error'), variant: "destructive" });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleNext = async () => {
    if (step === 1) {
      if (!formData.domain) {
        toast({ title: t('onb.required_fields_title'), description: t('onb.required_fields_desc'), variant: "destructive" });
        return;
      }
      const normalizedDomain = normalizeWordPressUrl(formData.domain);
      if (!normalizedDomain) {
        toast({ title: t('onb.invalid_url_title'), description: t('onb.invalid_url_desc'), variant: "destructive" });
        return;
      }
      if (normalizedDomain !== formData.domain) {
        setFormData((current) => ({ ...current, domain: normalizedDomain }));
      }
      if (skipTemplateStep) {
        // Sin plantillas no hay nada que elegir en el paso 2: creamos el site
        // ya y saltamos directo a "Conecta" (el indicador marca el 2 como
        // completado). Si el site ya se creó en este mismo flujo con el mismo
        // dominio (vuelta atrás desde el paso 3), avanzamos sin recrearlo.
        if (createdSite && createdSite.domain === normalizedDomain) {
          setStep(3);
          return;
        }
        await createSiteAndAdvance(normalizedDomain);
      } else {
        setStep(2);
      }
    } else if (step === 2) {
      // Template selection step -> create site
      await createSiteAndAdvance(formData.domain);
    } else if (step === 3) {
      setStep(4);
    }
  };

  const handleBack = () => {
    // Si el paso de plantillas se saltó, la vuelta atrás también lo salta.
    if (step === 3 && skipTemplateStep) {
      setStep(1);
      return;
    }
    if (step > 1) setStep(step - 1);
  };

  const handleComplete = () => {
    // Notify sidebar and all useSites instances about the new domain
    window.dispatchEvent(new CustomEvent('site-updated', { detail: { action: 'created' } }));
    setStep(1);
    setFormData({ domain: '' });
    setCreatedSite(null);
    setSelectedTemplateId(null);
    setSiteStatus('pending');
    setAutoLink(null);
    onComplete();
  };

  const handleCancel = async () => {
    // Si el emparejamiento ya tuvo éxito, cerrar NO puede borrar nada: el wizard
    // se queda en el paso 4 con el sitio conectado hasta que se pulsa "Finalizar".
    if (siteStatus === 'active') {
      handleComplete();
      return;
    }

    // If a site was created but the flow wasn't completed, delete it
    if (createdSite?.id && step > 2) {
      try {
        await deleteSite(createdSite.id);
      } catch (err) {
        console.warn('[Onboarding] Failed to delete site on cancel:', err);
      }
    }
    setStep(1);
    setFormData({ domain: '' });
    setCreatedSite(null);
    setSelectedTemplateId(null);
    setSiteStatus('pending');
    setAutoLink(null);
    onOpenChange(false);
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: t('onb.copied_title'), description: t('onb.copied_desc') });
    } catch (error) {
      toast({ title: t('common.error'), description: t('onb.copy_error'), variant: "destructive" });
    }
  };

  // Copia Backend URL + Site ID + Pair Code, uno por línea (pegado rápido en el plugin).
  const handleCopyAll = () => {
    if (!createdSite) return;
    handleCopy([
      `${t('onb.backend_url')}: ${ENV_CONFIG.EDGE_FUNCTIONS_URL}`,
      `${t('onb.site_id')}: ${createdSite.id}`,
      `${t('onb.pair_code')}: ${createdSite.pair_code}`,
    ].join('\n'));
  };

  // Abre los ajustes del plugin en el wp-admin del cliente con las credenciales
  // precargadas en la URL (el plugin las rellena solo).
  const handleOpenPluginSettings = () => {
    if (!createdSite) return;
    openExternal(wpAdminUrl(createdSite.domain, 'admin.php?page=siem-wordpress&siemwp_site_id=' + createdSite.id + '&siemwp_pair_code=' + encodeURIComponent(createdSite.pair_code)));
  };

  // Página de la última versión publicada en GitHub, con el ZIP del plugin.
  const handleDownloadPlugin = () => {
    openExternal(ENV_CONFIG.PLUGIN.DOWNLOAD_URL);
  };

  // Abre Plugins > Añadir nuevo > Subir plugin en el wp-admin del sitio.
  const handleOpenPluginUpload = () => {
    if (!createdSite) return;
    openExternal(wpAdminUrl(createdSite.domain, 'plugin-install.php?tab=upload'));
  };

  // El handoff asistido envía el linking token en el CUERPO de un POST. Sobre
  // HTTP público ese cuerpo viajaría en claro por la red del cliente, así que
  // sólo permitimos la conexión automática cuando el destino es HTTPS (o un host
  // de desarrollo local). Para sitios HTTP públicos degradamos a la conexión
  // manual, que no expone el token.
  const isAssistedTransportSafe = (domain: string): boolean => {
    try {
      const trimmed = (domain || '').trim();
      const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const u = new URL(withProtocol);
      if (u.protocol === 'https:') return true;
      const h = u.hostname.toLowerCase();
      return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local') || h.endsWith('.test');
    } catch {
      return false;
    }
  };

  // Conexión automática: emite un linking token de un solo uso (15 min) y abre
  // el wp-admin del cliente con él; el plugin canjea el token y se empareja
  // sin copiar credenciales.
  const handleAutoConnect = async () => {
    if (!createdSite || issuingLink) return;
    if (!isAssistedTransportSafe(createdSite.domain)) {
      toast({ title: t('onb.auto_insecure_title'), description: t('onb.auto_insecure_desc'), variant: "destructive" });
      return;
    }
    setIssuingLink(true);
    // Pestaña abierta de forma síncrona con el gesto del usuario para no chocar
    // con el bloqueador de pop-ups (mismo patrón que DelegatedLoginButton).
    // Anulamos su opener de inmediato: la pestaña del wp-admin del cliente nunca
    // debe conservar una referencia al panel.
    const tab = window.open('', '_blank');
    if (tab) {
      try { tab.opener = null; } catch (_e) { /* algunos navegadores lo bloquean; el noopener del fallback cubre el resto */ }
    }
    try {
      const { data, error } = await supabase.functions.invoke('issue-linking-token', {
        body: { site_id: createdSite.id },
      });
      if (error || !data?.success || !data?.linking_token) {
        tab?.close();
        if (errorStatus(error) === 429) {
          toast({ title: t('onb.auto_rate_limited_title'), description: t('onb.auto_rate_limited_desc'), variant: "destructive" });
        } else {
          toast({ title: t('onb.auto_link_error_title'), description: t('onb.auto_link_error_desc'), variant: "destructive" });
        }
        return;
      }
      // La URL se construye con wpAdminUrl, que respeta protocolo y
      // subdirectorio del dominio guardado (http, /wordpress, etc.).
      const url = wpAdminUrl(createdSite.domain, 'admin.php?page=siem-wordpress');
      postLinkingToken(tab, url, data.linking_token);
      setAutoLink({ expiresAt: new Date(data.expires_at).getTime() });
    } catch (error) {
      tab?.close();
      toast({ title: t('onb.auto_link_error_title'), description: t('onb.auto_link_error_desc'), variant: "destructive" });
    } finally {
      setIssuingLink(false);
    }
  };

  useEffect(() => {
    if (formData.domain && sites.length > 0) {
      const similarDomains = sites
        .filter((site) => site.domain.toLowerCase().includes(formData.domain.toLowerCase()) || formData.domain.toLowerCase().includes(site.domain.toLowerCase()))
        .map((site) => site.domain);
      setDomainCheck((prev) => {
        if (prev.similarDomains.length === similarDomains.length && prev.similarDomains.every((d, i) => d === similarDomains[i])) return prev;
        return { ...prev, similarDomains, hasError: similarDomains.length > 0 };
      });
    } else {
      setDomainCheck((prev) => {
        if (prev.similarDomains.length === 0 && !prev.hasError) return prev;
        return { ...prev, similarDomains: [], hasError: false };
      });
    }
  }, [formData.domain, sites]);

  // Detección en vivo del emparejamiento contra la edge pair-status (fuente de
  // verdad en BD). Activo desde que el operador entra en "Conecta" para saltar solos al éxito.
  useEffect(() => {
    if (!open || (step !== 3 && step !== 4) || !createdSite?.id || siteStatus === 'active') return;
    let cancelled = false;
    const checkPairStatus = async () => {
      try {
        const { data } = await supabase.functions.invoke('pair-status', {
          body: { site_id: createdSite.id },
        });
        if (cancelled || data?.active !== true) return;
        setSiteStatus('active');
        window.dispatchEvent(new CustomEvent('site-updated'));
        setStep((current) => (current === 3 ? 4 : current));
      } catch {
        // Error transitorio de red: el siguiente tick reintenta.
      }
    };
    checkPairStatus();
    const interval = setInterval(checkPairStatus, 3000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [open, step, createdSite?.id, siteStatus]);

  // Countdown mm:ss del enlace de conexión automática.
  useEffect(() => {
    if (!autoLink) {
      setLinkSecondsLeft(0);
      return;
    }
    const tick = () => setLinkSecondsLeft(Math.max(0, Math.floor((autoLink.expiresAt - Date.now()) / 1000)));
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [autoLink]);

  const stepRef = useRef(step);
  stepRef.current = step;

  if (!open) return null;

  const steps = [
    { number: 1, label: t('onb.step_config'), icon: Globe },
    { number: 2, label: t('onb.step_template'), icon: FileText },
    { number: 3, label: t('onb.step_connect'), icon: Code },
    { number: 4, label: t('onb.step_verify'), icon: Shield },
  ];

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-top-5 duration-300">
      {/* Header */}
      <Card className="border-border overflow-hidden">
        <div className="px-6 pt-5 pb-4">
          <div className="flex items-center justify-between mb-5">
            <div className="flex items-center gap-3">
              <h2 className="text-xl font-semibold text-foreground">{t('onb.title')}</h2>
            </div>
            <Button variant="ghost" size="icon" onClick={handleCancel} className="text-muted-foreground hover:text-foreground">
              <X className="h-5 w-5" />
            </Button>
          </div>

          {/* Step indicator */}
          <div className="flex items-center justify-center gap-0 mx-auto max-w-lg w-full">
            {steps.map((s, i) => (
              <div key={s.number} className={`flex items-center ${i < steps.length - 1 ? 'flex-1' : ''}`}>
                <div className="flex items-center gap-2.5 shrink-0 w-[130px]">
                  <div className={`flex items-center justify-center w-8 h-8 rounded-full text-sm font-semibold transition-all duration-300 ${
                    step > s.number
                      ? 'bg-primary text-primary-foreground'
                      : step === s.number
                        ? 'bg-primary text-primary-foreground shadow-md shadow-primary/30'
                        : 'bg-muted text-muted-foreground'
                  }`}>
                    {step > s.number ? <CheckCircle className="h-4 w-4" /> : s.number}
                  </div>
                  <span className={`text-sm font-medium hidden sm:block transition-colors ${
                    step >= s.number ? 'text-foreground' : 'text-muted-foreground'
                  }`}>
                    {s.label}
                  </span>
                </div>
                {i < steps.length - 1 && (
                  <div className={`h-px flex-1 mx-3 transition-colors duration-300 ${
                    step > s.number ? 'bg-primary' : 'bg-border'
                  }`} />
                )}
              </div>
            ))}
          </div>
        </div>

        <CardContent className="p-6">
          {/* Step 1: Domain Configuration */}
          {step === 1 && (
            <div className="space-y-6 animate-in fade-in slide-in-from-right-5 duration-300">
              <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
                <div className="lg:col-span-3 space-y-4">
                  <Card className="border-border">
                    <CardContent className="pt-5 space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="domain" className="flex items-center gap-2 text-sm font-medium">
                          <Globe className="h-3.5 w-3.5 text-primary" />
                          {t('onb.wp_url_label')}
                        </Label>
                        <Input id="domain" placeholder={t('onb.wp_url_placeholder')} value={formData.domain} onChange={(e) => setFormData({ ...formData, domain: e.target.value })} className="h-11" />
                        <p className="text-xs text-muted-foreground">{t('onb.wp_url_hint')}</p>
                        {showLocalDomainWarning && (
                          <Alert className="mt-3 border-warning/40 bg-warning/10">
                            <AlertTriangle className="h-4 w-4 text-warning" />
                            <AlertDescription className="space-y-1.5 text-sm">
                              <p className="font-semibold text-foreground">{t('onb.local_domain_warning_title')}</p>
                              <p className="text-muted-foreground leading-relaxed">{t('onb.local_domain_warning_desc')}</p>
                              <p className="text-xs font-medium text-foreground">{t('onb.local_domain_warning_recommendation')}</p>
                            </AlertDescription>
                          </Alert>
                        )}
                        {domainCheck.hasError && domainCheck.similarDomains.length > 0 && (
                          <Alert className="mt-2 border-warning/30 bg-warning/5">
                            <AlertTriangle className="h-4 w-4 text-warning" />
                            <AlertDescription className="text-sm">
                              <strong>{t('onb.similar_domains')}</strong>
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {domainCheck.similarDomains.map((domain) => (
                                  <Badge key={domain} variant="secondary" className="text-xs">{domain}</Badge>
                                ))}
                              </div>
                              <p className="text-xs mt-2 text-muted-foreground">{t('onb.similar_hint')}</p>
                            </AlertDescription>
                          </Alert>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                </div>

                <div className="lg:col-span-2">
                  {sites.length > 0 && (
                    <Card className="border-border h-full">
                      <CardContent className="pt-5">
                        <Label className="text-sm font-medium text-muted-foreground mb-3 block">
                          {t('onb.registered_count').replace('{count}', String(sites.length))}
                        </Label>
                        <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                          {sites.map((site) => (
                            <div key={site.id} className="flex items-center justify-between py-2 px-3 rounded-lg bg-muted/50 border border-border/50">
                              <span className="text-sm font-medium text-foreground truncate mr-2">{site.domain}</span>
                              <Badge variant={site.status === 'active' ? 'default' : 'secondary'} className="text-xs shrink-0">{site.status}</Badge>
                            </div>
                          ))}
                        </div>
                      </CardContent>
                    </Card>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Step 2: Template Selection */}
          {step === 2 && (
            <div className="space-y-4 animate-in fade-in slide-in-from-right-5 duration-300">
              <div className="max-w-2xl mx-auto">
                <h3 className="text-base font-semibold mb-1">{t('onb.template_title')}</h3>
                <p className="text-sm text-muted-foreground mb-4">
                  {t('onb.template_desc')}
                </p>
                <TemplateSelector
                  selectedTemplateId={selectedTemplateId}
                  onSelect={setSelectedTemplateId}
                />
              </div>
            </div>
          )}

          {/* Step 3: Connect (automatic pairing + manual fallback) */}
          {step === 3 && createdSite && (
            <div className="space-y-5 animate-in fade-in slide-in-from-right-5 duration-300">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Automatic connection (recommended) */}
                <Card className="border-primary/30 bg-primary/[0.03]">
                  <CardContent className="pt-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="font-semibold flex items-center gap-2 text-sm">
                        <Zap className="h-4 w-4 text-primary" />
                        {t('onb.auto_title')}
                      </h4>
                      <Badge variant="default" className="text-[10px] shrink-0">{t('onb.auto_recommended')}</Badge>
                    </div>
                    <div className="flex items-start gap-2 text-xs text-muted-foreground bg-muted/50 border border-border/50 rounded-lg px-3 py-2.5">
                      <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                      <span>{t('onb.auto_requires')}</span>
                    </div>

                    <div className="flex items-start gap-3">
                      <span className="flex-shrink-0 w-6 h-6 rounded-full bg-primary/10 text-primary text-xs font-semibold flex items-center justify-center mt-0.5">1</span>
                      <div className="flex-1 space-y-2 min-w-0">
                        <p className="text-sm text-muted-foreground leading-relaxed">{t('onb.auto_step1_desc')}</p>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <Button variant="outline" className="flex-1" onClick={handleDownloadPlugin}>
                            <DownloadSimple className="h-4 w-4 mr-2" />
                            {t('onb.download_zip_btn')}
                          </Button>
                          <Button variant="outline" className="flex-1" onClick={handleOpenPluginUpload}>
                            <ExternalLink className="h-4 w-4 mr-2" />
                            {t('onb.upload_plugin_btn')}
                          </Button>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-start gap-3">
                      <span className="flex-shrink-0 w-6 h-6 rounded-full bg-primary/10 text-primary text-xs font-semibold flex items-center justify-center mt-0.5">2</span>
                      <div className="flex-1 space-y-2 min-w-0">
                        <p className="text-sm text-muted-foreground leading-relaxed">{t('onb.backend_step_desc')}</p>
                        <BackendSettingsFields
                          backendUrl={ENV_CONFIG.EDGE_FUNCTIONS_URL}
                          panelOrigin={window.location.origin}
                          onCopy={handleCopy}
                        />
                      </div>
                    </div>

                    <div className="flex items-start gap-3">
                      <span className="flex-shrink-0 w-6 h-6 rounded-full bg-primary/10 text-primary text-xs font-semibold flex items-center justify-center mt-0.5">3</span>
                      <div className="flex-1 space-y-2 min-w-0">
                        <p className="text-sm text-muted-foreground leading-relaxed">{t('onb.auto_step2_desc')}</p>
                        {!autoLink ? (
                          <Button className="w-full" onClick={handleAutoConnect} disabled={issuingLink}>
                            {issuingLink ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Zap className="h-4 w-4 mr-2" />}
                            {t('onb.auto_connect_btn')}
                          </Button>
                        ) : (
                          <div className="space-y-2">
                            {linkSecondsLeft > 0 ? (
                              <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted/50 border border-border/50 rounded-lg px-3 py-2.5">
                                <Clock className="h-3.5 w-3.5 text-primary shrink-0" />
                                <span>{t('onb.auto_link_valid').replace('{time}', formatCountdown(linkSecondsLeft))}</span>
                              </div>
                            ) : (
                              <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/5 border border-destructive/20 rounded-lg px-3 py-2.5">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                <span>{t('onb.auto_link_expired')}</span>
                              </div>
                            )}
                            <Button variant="outline" className="w-full" onClick={handleAutoConnect} disabled={issuingLink}>
                              {issuingLink ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <ArrowsClockwise className="h-4 w-4 mr-2" />}
                              {t('onb.auto_regenerate')}
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>

                {/* Manual connection (fallback) */}
                <Card className="border-border">
                  <CardContent className="pt-5 space-y-4">
                    <div>
                      <h4 className="font-semibold flex items-center gap-2 text-sm">
                        <Shield className="h-4 w-4 text-muted-foreground" />
                        {t('onb.manual_title')}
                      </h4>
                      <p className="text-xs text-muted-foreground mt-1.5">{t('onb.manual_desc')}</p>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground uppercase tracking-wider">{t('onb.domain_with_proto')}</Label>
                      {editingDomain ? (
                        <div className="flex items-center gap-2">
                          <Input
                            value={editDomainValue}
                            onChange={(e) => setEditDomainValue(e.target.value)}
                            className="flex-1 h-10 text-sm"
                            placeholder={t('onb.domain_placeholder')}
                          />
                          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0" onClick={handleSaveDomain} disabled={savingDomain}>
                            {savingDomain ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                          </Button>
                          <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0" onClick={() => setEditingDomain(false)}>
                            <X className="h-4 w-4" />
                          </Button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-sm text-foreground bg-muted/50 rounded-lg px-3 py-2.5 border border-border/50 flex-1">{createdSite.domain}</p>
                          <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0" onClick={() => { setEditDomainValue(createdSite.domain); setEditingDomain(true); }}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                        </div>
                      )}
                    </div>
                    <BackendSettingsFields backendUrl={ENV_CONFIG.EDGE_FUNCTIONS_URL} onCopy={handleCopy} />
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground uppercase tracking-wider">{t('onb.site_id')}</Label>
                      <div className="flex items-center gap-2">
                        <Input value={createdSite.id} readOnly className="flex-1 h-10 font-mono text-sm" />
                        <Button variant="outline" size="icon" className="h-10 w-10 shrink-0" onClick={() => handleCopy(createdSite.id)}><Copy className="h-4 w-4" /></Button>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground uppercase tracking-wider">{t('onb.pair_code')}</Label>
                      <div className="flex items-center gap-2">
                        <Input value={createdSite.pair_code} readOnly className="flex-1 h-10 font-mono text-sm" />
                        <Button variant="outline" size="icon" className="h-10 w-10 shrink-0" onClick={() => handleCopy(createdSite.pair_code)}><Copy className="h-4 w-4" /></Button>
                      </div>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <Button variant="outline" className="flex-1" onClick={handleCopyAll}>
                        <Copy className="h-4 w-4 mr-2" />
                        {t('onb.manual_copy_all')}
                      </Button>
                      <Button variant="outline" className="flex-1" onClick={handleOpenPluginSettings}>
                        <ExternalLink className="h-4 w-4 mr-2" />
                        {t('onb.manual_open_settings')}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          )}

          {/* Step 4: Verification */}
          {step === 4 && (
            <div className="flex flex-col items-center justify-center py-12 animate-in fade-in slide-in-from-right-5 duration-300">
              <div className="flex items-center justify-center gap-8 sm:gap-14">
                <div className={`transition-all duration-700 p-4 rounded-2xl bg-muted/50 border border-border/50 ${siteStatus === 'active' ? 'scale-110 border-primary/30 bg-primary/5' : ''}`}>
                  <Globe weight="light" role="img" aria-label="WordPress" className="w-20 h-20 sm:w-24 sm:h-24 text-muted-foreground" />
                </div>
                <div className="relative w-32 sm:w-48 h-14 flex items-center justify-center overflow-hidden">
                  {siteStatus === 'pending' ? (
                    <>
                      <div className="absolute inset-y-0 left-0 right-0 flex items-center"><div className="w-full h-px bg-border" /></div>
                      <div className="absolute w-3 h-3 rounded-full bg-primary animate-[packet1_1.5s_ease-in-out_infinite]" />
                      <div className="absolute w-3 h-3 rounded-full bg-primary/70 animate-[packet2_1.5s_ease-in-out_infinite_0.5s]" />
                      <div className="absolute w-3 h-3 rounded-full bg-primary/40 animate-[packet3_1.5s_ease-in-out_infinite_1s]" />
                    </>
                  ) : (
                    <div className="flex items-center gap-1">
                      <div className="w-full h-1 bg-success rounded-full" />
                      <CheckCircle className="w-8 h-8 text-success animate-scale-in" />
                    </div>
                  )}
                </div>
                <div className={`transition-all duration-700 p-4 rounded-2xl bg-muted/50 border border-border/50 ${siteStatus === 'active' ? 'scale-110 border-primary/30 bg-primary/5' : ''}`}>
                  <img src={siemwpLogo} alt="SIEM WordPress" className="w-16 h-16 sm:w-20 sm:h-20 object-contain" />
                </div>
              </div>

              <div className="text-center space-y-2 mt-8 max-w-md">
                {siteStatus === 'pending' ? (
                  <>
                    <div className="flex items-center justify-center gap-2.5">
                      <Loader2 className="h-5 w-5 text-primary animate-spin" />
                      <h3 className="text-lg font-semibold">{t('onb.waiting_title')}</h3>
                    </div>
                    <p className="text-sm text-muted-foreground">{t('onb.waiting_desc')}</p>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-center gap-2.5">
                      <CheckCircle className="h-5 w-5 text-success" />
                      <h3 className="text-lg font-semibold text-success">{t('onb.linked_title')}</h3>
                    </div>
                    <p className="text-sm text-muted-foreground">{t('onb.linked_desc_prefix')} <strong className="text-foreground">{createdSite?.domain}</strong> {t('onb.linked_desc_suffix')}</p>
                  </>
                )}
              </div>

              {/* Notice */}
              <div className="flex items-start gap-2.5 bg-muted/50 border border-border/50 rounded-lg p-3.5 mt-8 max-w-lg">
                <Info className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {t('onb.notice_before')}<strong className="text-foreground">{t('onb.notice_em')}</strong>{t('onb.notice_after')}
                </p>
              </div>
            </div>
          )}

          {/* Navigation */}
          <div
            className="flex items-center justify-between pt-5 mt-5 border-t border-border"
          >
            <div className="flex gap-2">
              <Button variant="outline" onClick={handleCancel}>
                <X className="h-4 w-4 mr-2" />
                {t('common.cancel')}
              </Button>
              {step > 1 && (
                <Button variant="outline" onClick={handleBack}>
                  <ArrowLeft className="h-4 w-4 mr-2" />
                  {t('onb.back')}
                </Button>
              )}
            </div>
            <div>
              {step < 4 ? (
                <Button onClick={handleNext} disabled={loading}>
                  {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <ArrowRight className="h-4 w-4 mr-2" />}
                  {t('onb.next')}
                </Button>
              ) : (
                <Button onClick={handleComplete}>
                  <CheckCircle className="h-4 w-4 mr-2" />
                  {t('onb.finish')}
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <DomainLimitDialog open={showLimitDialog} onOpenChange={setShowLimitDialog} maxDomains={limitMax} />
    </div>
  );
}
