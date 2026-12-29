// Mini-wizard simulado de "enlazar una web" para /demo: versión en 2 pasos
// del wizard real de alta (DomainOnboardingFlow) sin sitios reales ni edge
// functions — la URL se auto-escribe, la "conexión" es un temporizador y el
// resultado se publica en demoLinkStore para que toda la demo lo refleje.
//
// La animación del paso 2 (WordPress ⟷ SIEM WordPress con paquetes viajando) es
// una copia de la del paso 4 de DomainOnboardingFlow.tsx (los keyframes
// packet1/2/3 son globales en index.css): si cambia allí, revisar esta.

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import {
  ArrowRight,
  CheckCircle,
  CircleNotch as Loader2,
  Globe,
  Info,
  X,
} from '@phosphor-icons/react';
import siemwpLogo from '@/assets/logo-mark.png';
import { toast } from 'sonner';
import { BackendSettingsFields } from '@/components/siemwp/BackendSettingsFields';
import { useLanguage } from '@/contexts/LanguageContext';
import { LINKED_DOMAIN, markDemoLinked } from '@/components/demo/demo-link-store';

interface DemoLinkWizardProps {
  /** Cerrado sin terminar (X / Cancelar). */
  onClose: () => void;
  /** Conexión simulada completada y botón Finalizar pulsado. */
  onComplete: () => void;
}

const FULL_URL = `https://${LINKED_DOMAIN}`;
const DEMO_BACKEND_URL = 'https://YOUR-PROJECT.supabase.co/functions/v1';
const TYPE_INTERVAL_MS = 35;
const LINK_DELAY_MS = 3500;

export const DemoLinkWizard = ({ onClose, onComplete }: DemoLinkWizardProps) => {
  const { t } = useLanguage();
  const [step, setStep] = useState<1 | 2>(1);
  const [status, setStatus] = useState<'pending' | 'active'>('pending');
  const [url, setUrl] = useState('');
  // Si el usuario toca el input, el auto-tipado se detiene y manda él.
  const userTypedRef = useRef(false);

  // Auto-tipado de la URL (instantáneo con prefers-reduced-motion).
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setUrl(FULL_URL);
      return;
    }
    let i = 0;
    const id = window.setInterval(() => {
      if (userTypedRef.current) {
        window.clearInterval(id);
        return;
      }
      i++;
      setUrl(FULL_URL.slice(0, i));
      if (i >= FULL_URL.length) window.clearInterval(id);
    }, TYPE_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, []);

  // Paso 2: la "conexión" tarda unos segundos y siempre sale bien. Si el
  // wizard se desmonta antes, el timeout se limpia y NO se marca enlazada.
  useEffect(() => {
    if (step !== 2) return;
    const id = window.setTimeout(() => {
      setStatus('active');
      markDemoLinked();
    }, LINK_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [step]);

  const handleCopy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t('onb.copied_title'));
    } catch {
      toast.error(t('onb.copy_error'));
    }
  };

  const steps = [
    { number: 1, label: t('onb.step_config') },
    { number: 2, label: t('onb.step_verify') },
  ];

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-top-5 duration-300">
      <Card className="border-border overflow-hidden">
        <div className="px-6 pt-5 pb-4">
          <div className="mb-5 flex items-center justify-between">
            <h2 className="text-xl font-semibold text-foreground">{t('onb.title')}</h2>
            <Button variant="ghost" size="icon" onClick={onClose} className="text-muted-foreground hover:text-foreground">
              <X className="h-5 w-5" />
            </Button>
          </div>

          {/* Stepper de 2 pasos, mismo lenguaje visual que el wizard real */}
          <div className="mx-auto flex w-full max-w-md items-center justify-center gap-0">
            {steps.map((s, i) => (
              <div key={s.number} className={`flex items-center ${i < steps.length - 1 ? 'flex-1' : ''}`}>
                <div className="flex w-[130px] shrink-0 items-center gap-2.5">
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold transition-all duration-300 ${
                      step > s.number
                        ? 'bg-primary text-primary-foreground'
                        : step === s.number
                          ? 'bg-primary text-primary-foreground shadow-md shadow-primary/30'
                          : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {step > s.number ? <CheckCircle className="h-4 w-4" /> : s.number}
                  </div>
                  <span
                    className={`hidden text-sm font-medium transition-colors sm:block ${
                      step >= s.number ? 'text-foreground' : 'text-muted-foreground'
                    }`}
                  >
                    {s.label}
                  </span>
                </div>
                {i < steps.length - 1 && (
                  <div className={`mx-3 h-px flex-1 transition-colors duration-300 ${step > s.number ? 'bg-primary' : 'bg-border'}`} />
                )}
              </div>
            ))}
          </div>
        </div>

        <CardContent className="p-6">
          {/* Paso 1: URL de la web (auto-tipada) */}
          {step === 1 && (
            <div className="animate-in fade-in slide-in-from-right-5 space-y-4 duration-300">
              <Card className="border-border">
                <CardContent className="space-y-2 pt-5">
                  <Label htmlFor="demo-link-url" className="flex items-center gap-2 text-sm font-medium">
                    <Globe className="h-3.5 w-3.5 text-primary" />
                    {t('onb.wp_url_label')}
                  </Label>
                  <Input
                    id="demo-link-url"
                    placeholder={t('onb.wp_url_placeholder')}
                    value={url}
                    onChange={(e) => {
                      userTypedRef.current = true;
                      setUrl(e.target.value);
                    }}
                    className="h-11"
                  />
                  <p className="text-xs text-muted-foreground">{t('onb.wp_url_hint')}</p>
                </CardContent>
              </Card>
              <Card className="border-border">
                <CardContent className="space-y-3 pt-5">
                  <p className="text-sm text-muted-foreground">{t('onb.auto_step1_desc')}</p>
                  <p className="text-sm text-muted-foreground">{t('onb.backend_step_desc')}</p>
                  <BackendSettingsFields backendUrl={DEMO_BACKEND_URL} onCopy={handleCopy} />
                </CardContent>
              </Card>
            </div>
          )}

          {/* Paso 2: verificación — animación duplicada del wizard real */}
          {step === 2 && (
            <div className="animate-in fade-in slide-in-from-right-5 flex flex-col items-center justify-center py-10 duration-300">
              <div className="flex items-center justify-center gap-8 sm:gap-14">
                <div
                  className={`rounded-2xl border border-border/50 bg-muted/50 p-4 transition-all duration-700 ${
                    status === 'active' ? 'scale-110 border-primary/30 bg-primary/5' : ''
                  }`}
                >
                  <Globe weight="light" role="img" aria-label="WordPress" className="h-20 w-20 text-muted-foreground sm:h-24 sm:w-24" />
                </div>
                <div className="relative flex h-14 w-32 items-center justify-center overflow-hidden sm:w-48">
                  {status === 'pending' ? (
                    <>
                      <div className="absolute inset-y-0 left-0 right-0 flex items-center">
                        <div className="h-px w-full bg-border" />
                      </div>
                      <div className="absolute h-3 w-3 rounded-full bg-primary animate-[packet1_1.5s_ease-in-out_infinite]" />
                      <div className="absolute h-3 w-3 rounded-full bg-primary/70 animate-[packet2_1.5s_ease-in-out_infinite_0.5s]" />
                      <div className="absolute h-3 w-3 rounded-full bg-primary/40 animate-[packet3_1.5s_ease-in-out_infinite_1s]" />
                    </>
                  ) : (
                    <div className="flex items-center gap-1">
                      <div className="h-1 w-full rounded-full bg-success" />
                      <CheckCircle className="h-8 w-8 text-success animate-scale-in" />
                    </div>
                  )}
                </div>
                <div
                  className={`rounded-2xl border border-border/50 bg-muted/50 p-4 transition-all duration-700 ${
                    status === 'active' ? 'scale-110 border-primary/30 bg-primary/5' : ''
                  }`}
                >
                  <img src={siemwpLogo} alt="SIEM WordPress" className="h-16 w-16 object-contain sm:h-20 sm:w-20" />
                </div>
              </div>

              <div className="mt-8 max-w-md space-y-2 text-center">
                {status === 'pending' ? (
                  <>
                    <div className="flex items-center justify-center gap-2.5">
                      <Loader2 className="h-5 w-5 animate-spin text-primary" />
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
                    <p className="text-sm text-muted-foreground">
                      {t('onb.linked_desc_prefix')} <strong className="text-foreground">{LINKED_DOMAIN}</strong>{' '}
                      {t('onb.linked_desc_suffix')}
                    </p>
                  </>
                )}
              </div>

              <div className="mt-8 flex max-w-lg items-start gap-2.5 rounded-lg border border-border/50 bg-muted/50 p-3.5">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <p className="text-xs leading-relaxed text-muted-foreground">{t('demo.link.sim_note')}</p>
              </div>
            </div>
          )}

          {/* Navegación */}
          <div className="mt-5 flex items-center justify-between border-t border-border pt-5">
            <Button variant="outline" onClick={onClose}>
              <X className="mr-2 h-4 w-4" />
              {t('common.cancel')}
            </Button>
            {step === 1 ? (
              <Button onClick={() => setStep(2)} disabled={!url.trim()}>
                <ArrowRight className="mr-2 h-4 w-4" />
                {t('onb.next')}
              </Button>
            ) : (
              <Button onClick={onComplete} disabled={status !== 'active'}>
                <CheckCircle className="mr-2 h-4 w-4" />
                {t('onb.finish')}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default DemoLinkWizard;
