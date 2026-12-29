import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Clock, ArrowsClockwise as RefreshCw, XCircle, Shield } from "@phosphor-icons/react";
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { useLanguage } from '@/contexts/LanguageContext';

interface Props {
  onCancel: () => void;
  onApproved: () => void;
}

export default function PendingApproval({ onCancel, onApproved }: Props) {
  const { t } = useLanguage();
  const { user, signOut } = useAuth();
  const { toast } = useToast();
  const [checking, setChecking] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    if (!user) return;
    const checkApproval = async () => {
      const { data } = await supabase.from('profiles').select('organization_id').eq('user_id', user.id).single();
      if (data?.organization_id) {
        toast({ title: t('pending.approved'), description: t('pending.approved_desc') });
        onApproved();
        return;
      }
      // Detectar rechazo: si el admin denegó la solicitud, avisar y volver al inicio en
      // vez de dejar al usuario esperando indefinidamente.
      const { data: reqs } = await supabase
        .from('join_requests' as any)
        .select('status')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(1);
      if ((reqs as any)?.[0]?.status === 'denied') {
        toast({ title: t('pending.denied'), description: t('pending.denied_desc'), variant: 'destructive' });
        onCancel();
      }
    };
    const interval = setInterval(checkApproval, 15000);
    return () => clearInterval(interval);
  }, [user, onApproved, onCancel, toast, t]);

  const handleManualCheck = async () => {
    setChecking(true);
    try {
      const { data } = await supabase.from('profiles').select('organization_id').eq('user_id', user!.id).single();
      if (data?.organization_id) {
        toast({ title: t('pending.approved'), description: t('pending.approved_desc') });
        onApproved();
        return;
      }
      const { data: reqs } = await supabase
        .from('join_requests' as any)
        .select('status')
        .eq('user_id', user!.id)
        .order('created_at', { ascending: false })
        .limit(1);
      if ((reqs as any)?.[0]?.status === 'denied') {
        toast({ title: t('pending.denied'), description: t('pending.denied_desc'), variant: 'destructive' });
        onCancel();
      } else {
        toast({ title: t('pending.still_pending'), description: t('pending.still_pending_desc') });
      }
    } finally { setChecking(false); }
  };

  const handleCancel = async () => {
    setCancelling(true);
    try {
      await supabase.from('join_requests' as any).delete().eq('user_id', user!.id).eq('status', 'pending');
      toast({ title: t('pending.cancelled'), description: t('pending.cancelled_desc') });
      onCancel();
    } finally { setCancelling(false); }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background via-muted/20 to-background p-4">
      <div className="w-full max-w-md space-y-6">
        <Card className="border-2 border-primary/20">
          <CardHeader className="text-center space-y-4">
            <div className="mx-auto bg-amber-500/10 p-4 rounded-full w-fit">
              <Clock className="h-10 w-10 text-amber-500 animate-pulse" />
            </div>
            <div>
              <CardTitle className="text-xl">{t('pending.waiting')}</CardTitle>
              <CardDescription className="mt-2">{t('pending.description')}</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="bg-muted/50 p-4 rounded-lg text-center">
              <p className="text-sm text-muted-foreground">{t('pending.auto_check')}</p>
            </div>
            <Button onClick={handleManualCheck} disabled={checking} variant="default" className="w-full gap-2">
              <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
              {checking ? t('pending.checking') : t('pending.check_status')}
            </Button>
            <Button onClick={handleCancel} disabled={cancelling} variant="outline" className="w-full gap-2 text-destructive hover:text-destructive">
              <XCircle className="h-4 w-4" />
              {cancelling ? t('pending.cancelling') : t('pending.cancel_request')}
            </Button>
          </CardContent>
        </Card>
        <div className="text-center">
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={signOut}>
            {t('org.sign_out')}
          </Button>
        </div>
      </div>
    </div>
  );
}