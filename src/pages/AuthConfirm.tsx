import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { CircleNotch as Loader2, CheckCircle, XCircle } from "@phosphor-icons/react";
import { useToast } from '@/hooks/use-toast';
import { useLanguage } from '@/contexts/LanguageContext';

// confirmed_login: Supabase ya verificó el email (solo redirige aquí con ?code=
// tras verificarlo) pero no hay sesión en este navegador: el enlace se abrió en
// otro dispositivo, o trae #access_token (flujo implícito, que el cliente PKCE
// rechaza a propósito).
type ConfirmationState = 'loading' | 'success' | 'error' | 'confirmed_login';

const AuthConfirm = () => {
  const { t } = useLanguage();
  const [confirmationState, setConfirmationState] = useState<ConfirmationState>('loading');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();

  // Esta página NO acepta tokens de la URL: el único camino a una sesión es el
  // canje PKCE que hace supabase-js al arrancar, y el ?code= solo vale en el
  // navegador que pidió el registro.
  useEffect(() => {
    let cancelled = false;
    const handleEmailConfirmation = async () => {
      const query = new URLSearchParams(window.location.search);
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const hasError = Boolean(
        query.get('error') || query.get('error_description') || hash.get('error') || hash.get('error_description')
      );
      const hasCode = Boolean(query.get('code'));
      const implicitLink = Boolean(hash.get('access_token')) && hash.get('type') === 'signup';

      if (hasError) {
        setConfirmationState('error');
        setErrorMessage(t('confirm.invalid_link'));
        return;
      }

      // getSession() espera a que supabase-js termine de procesar la URL
      // (canje del code incluido).
      const { data: { session } } = await supabase.auth.getSession();
      if (cancelled) return;

      if (session) {
        if (window.location.search || window.location.hash) {
          window.history.replaceState(null, '', window.location.pathname);
        }
        setConfirmationState('success');
        if (hasCode) {
          toast({ title: t('confirm.email_confirmed'), description: t('confirm.account_activated') });
        }
        setTimeout(() => navigate('/app', { replace: true }), 2000);
        return;
      }

      if (hasCode || implicitLink) {
        window.history.replaceState(null, '', window.location.pathname);
        setConfirmationState('confirmed_login');
        return;
      }

      setConfirmationState('error');
      setErrorMessage(t('confirm.invalid_params'));
    };
    void handleEmailConfirmation();
    return () => {
      cancelled = true;
    };
    // Solo al montar: la URL de confirmación se procesa una vez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRetryOrRedirect = () => {
    if (confirmationState === 'success' || user) navigate('/app', { replace: true });
    else navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-background to-primary/5 flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto w-16 h-16 rounded-full flex items-center justify-center mb-4">
            {confirmationState === 'loading' && <div className="bg-primary/10"><Loader2 className="h-8 w-8 text-primary animate-spin" /></div>}
            {confirmationState === 'success' && <div className="bg-green-100"><CheckCircle className="h-8 w-8 text-green-600" /></div>}
            {confirmationState === 'error' && <div className="bg-red-100"><XCircle className="h-8 w-8 text-red-600" /></div>}
            {confirmationState === 'confirmed_login' && <div className="bg-green-100"><CheckCircle className="h-8 w-8 text-green-600" /></div>}
          </div>
          <CardTitle className="text-2xl">
            {confirmationState === 'loading' && t('confirm.confirming')}
            {(confirmationState === 'success' || confirmationState === 'confirmed_login') && t('confirm.success')}
            {confirmationState === 'error' && t('confirm.error')}
          </CardTitle>
          <CardDescription>
            {confirmationState === 'loading' && t('confirm.verifying')}
            {confirmationState === 'success' && t('confirm.activated')}
            {confirmationState === 'error' && errorMessage}
            {confirmationState === 'confirmed_login' && t('confirm.confirmed_login')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {confirmationState !== 'loading' && (
            <Button onClick={handleRetryOrRedirect} className="w-full" variant={confirmationState === 'error' ? 'outline' : 'default'}>
              {confirmationState === 'success' ? t('confirm.go_to_panel') : confirmationState === 'confirmed_login' ? t('confirm.login') : t('auth.back_to_login')}
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default AuthConfirm;
