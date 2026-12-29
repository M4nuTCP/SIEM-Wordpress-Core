import { useEffect, useState } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Envelope as Mail, CheckCircle, Warning as AlertTriangle, ArrowLeft, ArrowsClockwise as RefreshCw, PaperPlaneTilt as Send, ArrowSquareOut as ExternalLink } from "@phosphor-icons/react";
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/contexts/LanguageContext';
import { openExternal } from "@/lib/openExternal";

const CheckEmail = () => {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const emailFromState = location.state?.email || '';
  const emailFromQuery = searchParams.get('email') || '';
  const email = emailFromState || emailFromQuery;
  
  const [showTroubleshooting, setShowTroubleshooting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const { toast } = useToast();

  const handleResendConfirmation = async () => {
    if (!email) {
      toast({ title: t('common.error'), description: t('check_email.no_email'), variant: "destructive" });
      return;
    }
    setIsResending(true);
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup', email,
        options: { emailRedirectTo: `${window.location.origin}/auth/confirm` }
      });
      if (error) {
        toast({ title: t('check_email.resend_error'), description: error.message, variant: "destructive" });
      } else {
        toast({ title: t('check_email.resent'), description: t('check_email.resent_desc') });
      }
    } catch (error) {
      toast({ title: t('common.error'), description: t('confirm.unexpected'), variant: "destructive" });
    } finally {
      setIsResending(false);
    }
  };

  const getEmailProvider = (email: string) => {
    if (email.includes('@gmail.com')) return { name: 'Gmail', url: 'https://mail.google.com' };
    if (email.includes('@outlook.') || email.includes('@hotmail.')) return { name: 'Outlook', url: 'https://outlook.live.com' };
    return null;
  };

  const emailProvider = email ? getEmailProvider(email) : null;

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-background to-primary/5 flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center space-y-4">
          <div className="mx-auto w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center">
            <Mail className="h-8 w-8 text-primary" />
          </div>
          <CardTitle className="text-2xl">{t('check_email.title')}</CardTitle>
          <CardDescription className="text-base">
            {t('check_email.sent_to')}
            {email && <div className="mt-2 font-semibold text-foreground break-all">{email}</div>}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <Alert className="border-primary/50 bg-primary/5">
            <CheckCircle className="h-4 w-4 text-primary" />
            <AlertDescription>
              <div className="space-y-2">
                <p className="font-semibold">{t('check_email.steps')}</p>
                <ol className="list-decimal list-inside space-y-1 text-sm">
                  <li>{t('check_email.step1')}</li>
                  <li>{t('check_email.step2')}</li>
                  <li>{t('check_email.step3')} <span className="font-semibold">"Confirm Signup"</span></li>
                  <li>{t('check_email.step4')}</li>
                </ol>
              </div>
            </AlertDescription>
          </Alert>

          {emailProvider && (
            <Button variant="default" className="w-full" onClick={() => openExternal(emailProvider.url)}>
              <ExternalLink className="mr-2 h-4 w-4" />
              {t('check_email.open')} {emailProvider.name}
            </Button>
          )}

          <Button variant="outline" className="w-full" onClick={handleResendConfirmation} disabled={isResending || !email}>
            {isResending ? (<><RefreshCw className="mr-2 h-4 w-4 animate-spin" />{t('check_email.resending')}</>) : (<><Send className="mr-2 h-4 w-4" />{t('check_email.resend')}</>)}
          </Button>

          {!showTroubleshooting ? (
            <Button variant="ghost" className="w-full" onClick={() => setShowTroubleshooting(true)}>
              <AlertTriangle className="mr-2 h-4 w-4" />
              {t('check_email.not_received')}
            </Button>
          ) : (
            <Alert className="border-orange-500/50 bg-orange-500/5">
              <AlertTriangle className="h-4 w-4 text-orange-500" />
              <AlertDescription>
                <div className="space-y-2 text-sm">
                  <p className="font-semibold">{t('check_email.troubleshoot_title')}</p>
                  <ul className="list-disc list-inside space-y-1 ml-2">
                    <li>{t('check_email.check_spam')}</li>
                    <li>{t('check_email.verify_email')}</li>
                    <li>{t('check_email.wait')}</li>
                    <li>{t('check_email.check_space')}</li>
                    <li>{t('check_email.use_resend')}</li>
                  </ul>
                  <p className="mt-3 text-xs text-muted-foreground">{t('check_email.persist')}</p>
                </div>
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-col gap-2">
            <Button onClick={() => navigate('/login', { replace: true })} variant="outline" className="w-full">
              <ArrowLeft className="mr-2 h-4 w-4" />
              {t('auth.back_to_login')}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default CheckEmail;