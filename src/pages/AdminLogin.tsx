import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Shield, Lock, User, CircleNotch as Loader2, Warning as AlertTriangle, Timer, ArrowLeft } from "@phosphor-icons/react";
import { createAdminSession } from '@/utils/adminSessionValidator';
import { useToast } from '@/hooks/use-toast';
import { ENV_CONFIG } from '@/config/environment';
import { useAntiBot } from '@/hooks/useAntiBot';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useLanguage } from '@/contexts/LanguageContext';
import { OtpCodeInput } from '@/components/auth/OtpCodeInput';

// Acceso en dos pasos, siempre: usuario + contraseña y después el código de la
// app de autenticación. La primera vez (o tras un reinicio del 2FA) el servidor
// devuelve el QR para configurarla; la sesión del panel solo se emite con un
// código válido.
type Step =
  | { kind: 'credentials' }
  | { kind: 'verify'; ticket: string }
  | { kind: 'enroll'; ticket: string; otpauthUri: string; secret: string };

export default function AdminLogin() {
  const { t } = useLanguage();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<Step>({ kind: 'credentials' });
  const [isLoading, setIsLoading] = useState(false);
  const { toast } = useToast();
  const antiBot = useAntiBot();

  const post = (body: Record<string, string>) =>
    fetch(`${ENV_CONFIG.SUPABASE_URL}/functions/v1/admin-auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  const backToCredentials = () => {
    setStep({ kind: 'credentials' });
    setCode('');
    setPassword('');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const botError = antiBot.validate();
    if (botError) {
      toast({ title: t('vadmin.security_protection'), description: botError, variant: "destructive" });
      return;
    }
    setIsLoading(true);
    if (antiBot.progressiveDelay > 0) {
      await new Promise(r => setTimeout(r, antiBot.progressiveDelay));
    }
    try {
      const response = await post({ username, password });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.step === 'verify' && data.ticket) {
        antiBot.recordSuccess();
        setStep({ kind: 'verify', ticket: data.ticket });
      } else if (response.ok && data.step === 'enroll' && data.ticket && data.otpauth_uri) {
        antiBot.recordSuccess();
        setStep({ kind: 'enroll', ticket: data.ticket, otpauthUri: data.otpauth_uri, secret: data.secret });
      } else if (response.status === 429) {
        toast({ title: t('vadmin.access_denied'), description: t('vadmin.too_many_attempts'), variant: "destructive" });
      } else {
        antiBot.recordFailure();
        toast({ title: t('vadmin.access_denied'), description: t('vadmin.invalid_credentials'), variant: "destructive" });
      }
    } catch {
      toast({ title: t('common.error'), description: t('vadmin.connection_error'), variant: "destructive" });
    } finally {
      setIsLoading(false);
    }
  };

  const submitCode = async (value: string) => {
    if (step.kind === 'credentials' || value.length !== 6 || isLoading) return;
    setIsLoading(true);
    try {
      const response = await post({ ticket: step.ticket, code: value });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.token && data.expires_at) {
        createAdminSession(data.token, data.expires_at);
        toast({
          title: t('vadmin.access_granted'),
          description: step.kind === 'enroll' ? t('vadmin.mfa_enrolled') : t('vadmin.welcome_admin'),
        });
        window.location.href = '/admin';
        return;
      }
      setCode('');
      if (response.status === 401 && data.code === 'ticket_expired') {
        toast({ title: t('vadmin.access_denied'), description: t('vadmin.mfa_ticket_expired'), variant: "destructive" });
        backToCredentials();
      } else if (response.status === 429) {
        toast({ title: t('vadmin.access_denied'), description: t('vadmin.too_many_attempts'), variant: "destructive" });
        backToCredentials();
      } else {
        toast({ title: t('vadmin.access_denied'), description: t('vadmin.mfa_wrong_code'), variant: "destructive" });
      }
    } catch {
      toast({ title: t('common.error'), description: t('vadmin.connection_error'), variant: "destructive" });
    } finally {
      setIsLoading(false);
    }
  };

  const codeStep = step.kind !== 'credentials';

  return (
    <div className="min-h-screen flex items-center justify-center bg-background relative overflow-hidden">
      <div className="absolute inset-0 opacity-[0.03] dark:opacity-[0.05]" style={{ backgroundImage: `linear-gradient(hsl(var(--foreground)) 1px, transparent 1px), linear-gradient(90deg, hsl(var(--foreground)) 1px, transparent 1px)`, backgroundSize: '60px 60px' }} />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] rounded-full bg-destructive/5 blur-[120px]" />

      <div className={`relative z-10 w-full mx-4 ${step.kind === 'enroll' ? 'max-w-md' : 'max-w-sm'}`}>
        <div className="text-center mb-8">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {step.kind === 'enroll' ? t('vadmin.mfa_setup_title') : step.kind === 'verify' ? t('vadmin.mfa_verify_title') : 'Admin Panel'}
          </h1>
          <p className="text-sm text-muted-foreground mt-1.5">
            {step.kind === 'enroll' ? t('vadmin.mfa_setup_subtitle') : step.kind === 'verify' ? t('vadmin.mfa_verify_subtitle') : t('vadmin.restricted_access')}
          </p>
        </div>

        <div className="rounded-xl border bg-card p-6 shadow-lg shadow-destructive/5">
          {step.kind === 'credentials' && antiBot.isLockedOut && (
            <Alert variant="destructive" className="mb-4">
              <Timer className="h-4 w-4" />
              <AlertDescription>
                {t('vadmin.account_locked')} <strong>{antiBot.lockoutSecondsLeft}s</strong> {t('vadmin.before_retry')}
              </AlertDescription>
            </Alert>
          )}

          {step.kind === 'credentials' && antiBot.failedAttempts >= 3 && !antiBot.isLockedOut && (
            <Alert className="mb-4 border-amber-500/50 bg-amber-500/10">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              <AlertDescription className="text-sm">
                {antiBot.failedAttempts} {t('vadmin.failed_attempts')} {antiBot.failedAttempts >= 5 ? t('vadmin.lock_soon') : t('vadmin.verify_credentials')}
              </AlertDescription>
            </Alert>
          )}

          {step.kind === 'credentials' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="absolute -left-[9999px]" aria-hidden="true" tabIndex={-1}>
                <input type="text" name="website_url" autoComplete="off" value={antiBot.honeypotValue} onChange={(e) => antiBot.setHoneypotValue(e.target.value)} tabIndex={-1} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="username" className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{t('vadmin.username')}</Label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/60" />
                  <Input id="username" type="text" placeholder="admin" value={username} onChange={(e) => setUsername(e.target.value)} className="pl-10 h-11 bg-muted/30 border-border/60 focus:bg-card transition-colors" required disabled={isLoading || antiBot.isLockedOut} />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="password" className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{t('vadmin.password')}</Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/60" />
                  <Input id="password" type="password" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} className="pl-10 h-11 bg-muted/30 border-border/60 focus:bg-card transition-colors" required disabled={isLoading || antiBot.isLockedOut} />
                </div>
              </div>

              {antiBot.showCaptcha && !antiBot.isLockedOut && (
                <div className="space-y-1.5 p-3 rounded-lg border border-amber-500/30 bg-amber-500/5">
                  <Label className="text-xs font-medium text-amber-600 dark:text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
                    <Shield className="h-3.5 w-3.5" />{t('vadmin.security_verification')}
                  </Label>
                  <p className="text-sm font-medium text-foreground">{antiBot.captchaQuestion}</p>
                  <Input type="number" placeholder={t('vadmin.your_answer')} value={antiBot.captchaInput} onChange={(e) => antiBot.setCaptchaInput(e.target.value)} className="h-10 bg-muted/30" required />
                </div>
              )}

              <Button type="submit" className="w-full h-11 bg-destructive hover:bg-destructive/90 text-destructive-foreground font-medium mt-2" disabled={isLoading || antiBot.isLockedOut}>
                {isLoading ? (<><Loader2 className="h-4 w-4 mr-2 animate-spin" />{t('vadmin.verifying')}</>) : antiBot.isLockedOut ? (<><Timer className="h-4 w-4 mr-2" />{t('vadmin.locked')} ({antiBot.lockoutSecondsLeft}s)</>) : (t('vadmin.access'))}
              </Button>
            </form>
          )}

          {step.kind === 'enroll' && (
            <div className="space-y-5" data-testid="admin-mfa-enroll">
              <ol className="space-y-2 text-sm text-muted-foreground">
                <li className="flex gap-2"><span className="font-semibold text-foreground">1.</span>{t('vadmin.mfa_setup_step1')}</li>
                <li className="flex gap-2"><span className="font-semibold text-foreground">2.</span>{t('vadmin.mfa_setup_step2')}</li>
                <li className="flex gap-2"><span className="font-semibold text-foreground">3.</span>{t('vadmin.mfa_setup_step3')}</li>
              </ol>
              <div className="flex justify-center">
                <div className="rounded-xl border border-border bg-white p-3">
                  <QRCodeSVG value={step.otpauthUri} size={176} level="M" includeMargin={false} />
                </div>
              </div>
              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t('vadmin.mfa_manual_key')}</p>
                <p className="mt-1 break-all font-mono text-sm text-foreground select-all">{step.secret.replace(/(.{4})/g, '$1 ').trim()}</p>
              </div>
            </div>
          )}

          {codeStep && (
            <div className={`space-y-4 ${step.kind === 'enroll' ? 'mt-5 border-t border-border pt-5' : ''}`}>
              <Label className="block text-center text-xs font-medium text-muted-foreground uppercase tracking-wider">{t('vadmin.mfa_code_label')}</Label>
              <OtpCodeInput value={code} onChange={setCode} onComplete={submitCode} disabled={isLoading} autoFocus ariaLabel={t('vadmin.mfa_code_label')} />
              <Button type="button" className="w-full h-11 bg-destructive hover:bg-destructive/90 text-destructive-foreground font-medium" disabled={isLoading || code.length !== 6} onClick={() => submitCode(code)}>
                {isLoading ? (<><Loader2 className="h-4 w-4 mr-2 animate-spin" />{t('vadmin.verifying')}</>) : step.kind === 'enroll' ? t('vadmin.mfa_confirm_setup') : t('vadmin.mfa_verify')}
              </Button>
              <button type="button" onClick={backToCredentials} disabled={isLoading} className="mx-auto flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground">
                <ArrowLeft className="h-3.5 w-3.5" />{t('vadmin.mfa_back')}
              </button>
            </div>
          )}
        </div>

        <p className="text-center text-xs text-muted-foreground/50 mt-6">{t('vadmin.admin_panel')}</p>
      </div>
    </div>
  );
}
