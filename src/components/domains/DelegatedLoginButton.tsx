import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { SignIn as LogIn } from '@phosphor-icons/react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { useLanguage } from '@/contexts/LanguageContext';
import { cn } from '@/lib/utils';
import { openExternal } from "@/lib/openExternal";

interface AdminUser {
  id: number;
  login: string;
  display_name: string;
  email_masked: string;
}

interface DelegatedLoginButtonProps {
  siteId: string;
  /** Si es true, el botón ocupa todo el ancho disponible (útil en tarjetas). */
  fullWidth?: boolean;
  /** Clases extra para el botón disparador. */
  triggerClassName?: string;
}

// Status HTTP de una respuesta de error de supabase.functions.invoke, si existe.
const errorStatus = (error: unknown): number | null => {
  const ctx = (error as { context?: { status?: number } } | null)?.context;
  return typeof ctx?.status === 'number' ? ctx.status : null;
};

// La edge function espera a su vez la respuesta del plugin; si el sitio WordPress
// está caído o muy lento, sin este tope el diálogo se quedaría cargando sin fin.
const INVOKE_TIMEOUT_MS = 15000;

const invokeDelegatedLogin = async (body: Record<string, unknown>) => {
  let timer: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error('siemwp_invoke_timeout')), INVOKE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      supabase.functions.invoke('delegated-login', { body }),
      timeout,
    ]);
  } finally {
    window.clearTimeout(timer);
  }
};

const isInvokeTimeout = (e: unknown): boolean =>
  e instanceof Error && e.message === 'siemwp_invoke_timeout';

/**
 * Botón de acceso delegado a wp-admin. Abre un diálogo donde el operador elige
 * el administrador destino y re-autentica (step-up) antes de emitir un token de
 * un solo uso. Solo se monta si el plugin del sitio soporta la feature (el
 * componente padre comprueba la versión).
 */
export const DelegatedLoginButton: React.FC<DelegatedLoginButtonProps> = ({ siteId, fullWidth, triggerClassName }) => {
  const { user, isAdmin } = useAuth();
  const { toast } = useToast();
  const { t } = useLanguage();

  const [open, setOpen] = useState(false);
  const [loadingAdmins, setLoadingAdmins] = useState(false);
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Si el operador tiene 2FA, la re-autenticación con contraseña deja la sesión
  // en aal1 y delegated-login exige aal2: se pide
  // también el código TOTP en el mismo diálogo.
  const totpFactor = (user?.factors || []).find(
    (factor) => factor.factor_type === 'totp' && factor.status === 'verified',
  );
  const needsTotp = Boolean(totpFactor);

  const loadAdmins = async () => {
    setAdmins([]);
    setSelected('');
    setLoadError(null);
    setLoadingAdmins(true);
    try {
      const { data, error } = await invokeDelegatedLogin({ action: 'list_admins', site_id: siteId });
      if (error || !data?.success) {
        const status = errorStatus(error);
        if (status === 403) {
          // Kill switch del sitio apagado: mensaje accionable, no error genérico.
          setLoadError(t('domain.delegated_login.disabled_error'));
        } else if (status === 429) {
          setLoadError(t('domain.delegated_login.rate_limited_desc'));
        } else {
          setLoadError(t('domain.delegated_login.load_error'));
        }
        return;
      }
      const list: AdminUser[] = data.admins || [];
      setAdmins(list);
      if (list.length > 0) setSelected(String(list[0].id));
    } catch (e) {
      setLoadError(isInvokeTimeout(e)
        ? t('domain.delegated_login.load_timeout')
        : t('domain.delegated_login.connection_error'));
    } finally {
      setLoadingAdmins(false);
    }
  };

  const openDialog = () => {
    setOpen(true);
    setPassword('');
    setTotpCode('');
    void loadAdmins();
  };

  const handleSubmit = async () => {
    if (!selected || !password) return;
    if (needsTotp && totpCode.trim().length < 6) return;
    const target = admins.find((a) => String(a.id) === selected);
    if (!target) return;

    setSubmitting(true);
    // Abrimos la pestaña de forma síncrona con el gesto del usuario para no
    // chocar con el bloqueador de pop-ups; le asignamos la URL al resolver.
    const tab = window.open('', '_blank');
    // La pestaña acabará en el wp-admin del cliente: sin referencia al panel
    // (evita que esa web pueda redirigir esta pestaña; mismo patrón que el
    // onboarding asistido).
    if (tab) {
      try { tab.opener = null; } catch (_e) { /* algunos navegadores lo bloquean */ }
    }

    try {
      // Step-up: re-autenticación del operador (refresca la sesión → amr reciente).
      if (!user?.email) {
        toast({ title: t('domain.delegated_login.no_email_title'), description: t('domain.delegated_login.no_email_desc'), variant: 'destructive' });
        tab?.close();
        return;
      }
      const { error: reauthError } = await supabase.auth.signInWithPassword({ email: user.email, password });
      if (reauthError) {
        toast({ title: t('domain.delegated_login.reauth_failed_title'), description: t('domain.delegated_login.reauth_failed_desc'), variant: 'destructive' });
        tab?.close();
        return;
      }

      // Segundo factor: sube la sesión recién re-autenticada a aal2.
      if (totpFactor) {
        const { error: mfaError } = await supabase.auth.mfa.challengeAndVerify({
          factorId: totpFactor.id,
          code: totpCode.trim(),
        });
        if (mfaError) {
          toast({ title: t('domain.delegated_login.reauth_failed_title'), description: t('domain.delegated_login.totp_failed_desc'), variant: 'destructive' });
          tab?.close();
          return;
        }
      }

      const { data, error } = await invokeDelegatedLogin({
        action: 'issue',
        site_id: siteId,
        target_wp_user_id: target.id,
        target_wp_login: target.login,
      });

      if (error || !data?.success || !data?.login_url) {
        const status = errorStatus(error);
        if (status === 429) {
          toast({ title: t('domain.delegated_login.rate_limited_title'), description: t('domain.delegated_login.rate_limited_desc'), variant: 'destructive' });
        } else if (status === 403) {
          toast({ title: t('domain.delegated_login.issue_failed_title'), description: t('domain.delegated_login.disabled_error'), variant: 'destructive' });
        } else {
          toast({ title: t('domain.delegated_login.issue_failed_title'), description: t('domain.delegated_login.issue_failed_desc'), variant: 'destructive' });
        }
        tab?.close();
        return;
      }

      if (tab) tab.location.href = data.login_url;
      else openExternal(data.login_url);

      setOpen(false);
      setPassword('');
      setTotpCode('');
      toast({ title: t('domain.delegated_login.granted_title'), description: t('domain.delegated_login.granted_desc', { login: target.login }) });
    } catch (e) {
      toast({
        title: t('domain.delegated_login.error_title'),
        description: isInvokeTimeout(e) ? t('domain.delegated_login.load_timeout') : t('domain.delegated_login.error_desc'),
        variant: 'destructive',
      });
      tab?.close();
    } finally {
      setSubmitting(false);
    }
  };

  // Solo los admins de la organización pueden abrir wp-admin (delegated-login
  // rechaza al resto con 403).
  if (!isAdmin) return null;

  return (
    <>
      <Button
        variant="outline"
        onClick={openDialog}
        className={cn(
          'flex items-center gap-2 justify-center',
          fullWidth ? 'w-full' : 'min-w-[180px]',
          triggerClassName,
        )}
      >
        <LogIn className="h-4 w-4" />
        {t('domain.delegated_login.button')}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-card border border-border">
          <DialogHeader>
            <DialogTitle>{t('domain.delegated_login.title')}</DialogTitle>
            <DialogDescription>{t('domain.delegated_login.description')}</DialogDescription>
          </DialogHeader>

          {loadingAdmins ? (
            <LoadingSpinner message={t('domain.delegated_login.loading_admins')} />
          ) : loadError ? (
            <div className="space-y-3">
              <Alert variant="destructive"><AlertDescription>{loadError}</AlertDescription></Alert>
              <Button variant="outline" size="sm" onClick={() => void loadAdmins()}>
                {t('domain.delegated_login.retry')}
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>{t('domain.delegated_login.login_as')}</Label>
                <RadioGroup value={selected} onValueChange={setSelected} className="space-y-1 max-h-56 overflow-y-auto">
                  {admins.map((a) => (
                    <div key={a.id} className="flex items-center gap-2">
                      <RadioGroupItem value={String(a.id)} id={`admin-${a.id}`} />
                      <Label htmlFor={`admin-${a.id}`} className="font-normal cursor-pointer">
                        {a.display_name} <span className="text-muted-foreground">({a.login} · {a.email_masked})</span>
                      </Label>
                    </div>
                  ))}
                  {admins.length === 0 && (
                    <p className="text-sm text-muted-foreground">{t('domain.delegated_login.no_admins')}</p>
                  )}
                </RadioGroup>
              </div>

              <div className="space-y-2">
                <Label htmlFor="delegated-stepup">{t('domain.delegated_login.confirm_password')}</Label>
                <Input
                  id="delegated-stepup"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t('domain.delegated_login.password_placeholder')}
                />
              </div>

              {needsTotp && (
                <div className="space-y-2">
                  <Label htmlFor="delegated-stepup-totp">{t('domain.delegated_login.totp_label')}</Label>
                  <Input
                    id="delegated-stepup-totp"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                    placeholder={t('domain.delegated_login.totp_placeholder')}
                  />
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={submitting}>
              {t('domain.delegated_login.cancel')}
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={submitting || loadingAdmins || !!loadError || !selected || !password || (needsTotp && totpCode.length < 6)}
            >
              {submitting ? t('domain.delegated_login.submitting') : t('domain.delegated_login.submit')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
