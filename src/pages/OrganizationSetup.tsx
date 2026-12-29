import { useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Buildings as Building2, Users, ArrowLeft, ArrowRight, Check, SignOut as LogOut, ShieldCheck, UserPlus, Gear as Settings, Lock } from "@phosphor-icons/react";
import siemwpLogo from '@/assets/logo-mark.png';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/contexts/LanguageContext';

interface Props {
  onRequestSent: () => void;
  onOrganizationCreated: () => void;
}

export default function OrganizationSetup({ onRequestSent, onOrganizationCreated }: Props) {
  const [mode, setMode] = useState<'choose' | 'create' | 'join'>('choose');
  const [orgName, setOrgName] = useState('');
  const [siemId, setSiemId] = useState('');
  const [joinPassword, setJoinPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();
  const { signOut } = useAuth();
  const { t } = useLanguage();

  const extractFunctionError = async (err: any) => {
    if (err?.context && typeof err.context.json === 'function') {
      try {
        const body = await err.context.json();
        return body;
      } catch {
        return { error: err.message };
      }
    }
    return { error: err?.message || t('common.error') };
  };

  const handleCreate = async () => {
    if (!orgName.trim() || orgName.trim().length < 2) {
      toast({ title: t('org.name_required'), description: t('org.name_min'), variant: 'destructive' });
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('create-organization', {
        body: { name: orgName.trim() }
      });
      if (error) {
        const body = await extractFunctionError(error);
        throw new Error(body?.error || error.message);
      }
      if (data?.error) throw new Error(data.error);
      toast({ title: t('org.created_success'), description: `${t('org.siem_id_is')} ${data.siem_id}` });
      onOrganizationCreated();
    } catch (err: any) {
      toast({ title: t('common.error'), description: err.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const handleJoin = async () => {
    if (!siemId.trim() || !joinPassword.trim()) {
      toast({ title: t('org.fields_required'), description: t('org.enter_siem_password'), variant: 'destructive' });
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('join-organization', {
        body: { siem_id: siemId.trim().toUpperCase(), password: joinPassword.trim() }
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: t('org.request_sent'), description: t('org.request_sent_desc') });
      onRequestSent();
    } catch (err: any) {
      toast({ title: t('common.error'), description: err.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background relative overflow-hidden p-4">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,hsl(var(--primary)/0.08),transparent_50%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_right,hsl(var(--primary)/0.05),transparent_50%)]" />
      
      <div className="w-full max-w-3xl space-y-8 relative z-10">
        <div className="text-center space-y-4">
          <div className="mx-auto w-fit relative">
            <div className="absolute -inset-3 bg-primary/10 rounded-2xl blur-xl" />
            <img src={siemwpLogo} alt="SIEM WordPress" className="h-14 w-14 object-contain relative" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {t('org.setup_title')}
            </h1>
            <p className="text-sm text-muted-foreground max-w-sm mx-auto leading-relaxed">
              {t('org.setup_desc')}
            </p>
          </div>
        </div>

        {mode === 'choose' && (
          <div className="grid md:grid-cols-2 gap-4">
            <button
              onClick={() => setMode('create')}
              className="group text-left rounded-xl border-2 border-border bg-card p-8 hover:border-primary/60 hover:shadow-lg hover:shadow-primary/5 transition-all duration-300"
            >
              <div className="space-y-5">
                <div className="flex items-center gap-3">
                  <div className="bg-primary/10 p-3 rounded-lg group-hover:bg-primary/15 transition-colors">
                    <Building2 className="h-6 w-6 text-primary" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-foreground">{t('org.create_siem')}</h3>
                    <p className="text-sm text-muted-foreground">{t('org.new_org')}</p>
                  </div>
                </div>
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                    <Check className="h-4 w-4 text-primary flex-shrink-0" />
                    <span>{t('org.admin_panel')}</span>
                  </div>
                  <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                    <Check className="h-4 w-4 text-primary flex-shrink-0" />
                    <span>{t('org.team_management')}</span>
                  </div>
                  <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                    <Check className="h-4 w-4 text-primary flex-shrink-0" />
                    <span>{t('org.invite_users')}</span>
                  </div>
                </div>
                <Button className="w-full h-11 gap-2 mt-1 text-sm" variant="default">
                  {t('org.create_siem')} <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </button>

            <button
              onClick={() => setMode('join')}
              className="group text-left rounded-xl border-2 border-border bg-card p-8 hover:border-primary/60 hover:shadow-lg hover:shadow-primary/5 transition-all duration-300"
            >
              <div className="space-y-5">
                <div className="flex items-center gap-3">
                  <div className="bg-primary/10 p-3 rounded-lg group-hover:bg-primary/15 transition-colors">
                    <Users className="h-6 w-6 text-primary" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-foreground">{t('org.join_siem')}</h3>
                    <p className="text-sm text-muted-foreground">{t('org.existing_org')}</p>
                  </div>
                </div>
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                    <Check className="h-4 w-4 text-primary flex-shrink-0" />
                    <span>{t('org.team_access')}</span>
                  </div>
                  <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                    <Check className="h-4 w-4 text-primary flex-shrink-0" />
                    <span>{t('org.alert_monitoring')}</span>
                  </div>
                  <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                    <Check className="h-4 w-4 text-primary flex-shrink-0" />
                    <span>{t('org.requires_approval')}</span>
                  </div>
                </div>
                <Button className="w-full h-11 gap-2 mt-1 text-sm" variant="default">
                  {t('org.join')} <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </button>
          </div>
        )}

        {mode === 'create' && (
          <div className="rounded-xl border-2 border-border bg-card overflow-hidden">
            <div className="p-5 pb-4 border-b border-border/50">
              <button
                onClick={() => setMode('choose')}
                className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors mb-3"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> {t('common.back')}
              </button>
              <div className="flex items-center gap-3">
                <div className="bg-primary/10 p-2 rounded-lg">
                  <Building2 className="h-5 w-5 text-primary" />
                </div>
                <div>
                  <h2 className="font-semibold text-foreground">{t('org.create_new')}</h2>
                  <p className="text-xs text-muted-foreground">{t('org.auto_generated')}</p>
                </div>
              </div>
            </div>
            <div className="p-5 space-y-4">
              <div className="space-y-2">
                <Label htmlFor="orgName" className="text-sm font-medium">{t('org.org_name')}</Label>
                <Input
                  id="orgName"
                  placeholder="Acme Corp"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  disabled={loading}
                  autoFocus
                  className="h-11"
                />
              </div>
              <Button onClick={handleCreate} disabled={loading || !orgName.trim()} className="w-full h-11 gap-2 font-medium">
                {loading ? (
                  <span className="flex items-center gap-2">
                    <span className="h-4 w-4 border-2 border-primary-foreground/30 border-t-primary-foreground rounded-full animate-spin" />
                    {t('common.creating')}
                  </span>
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4" />
                    {t('org.create_org')}
                  </>
                )}
              </Button>
            </div>
          </div>
        )}

        {mode === 'join' && (
          <div className="rounded-xl border-2 border-border bg-card overflow-hidden">
            <div className="p-5 pb-4 border-b border-border/50">
              <button
                onClick={() => setMode('choose')}
                className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors mb-3"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> {t('common.back')}
              </button>
              <div className="flex items-center gap-3">
                <div className="bg-muted p-2 rounded-lg">
                  <UserPlus className="h-5 w-5 text-foreground/70" />
                </div>
                <div>
                  <h2 className="font-semibold text-foreground">{t('org.join_org')}</h2>
                  <p className="text-xs text-muted-foreground">{t('org.enter_credentials')}</p>
                </div>
              </div>
            </div>
            <div className="p-5 space-y-4">
              <div className="space-y-2">
                <Label htmlFor="siemId" className="text-sm font-medium">SIEM ID</Label>
                <Input
                  id="siemId"
                  placeholder="SIEM-XXXXXX"
                  value={siemId}
                  onChange={(e) => setSiemId(e.target.value.toUpperCase())}
                  disabled={loading}
                  className="font-mono h-11"
                  autoFocus
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="joinPassword" className="text-sm font-medium">{t('org.access_password')}</Label>
                <Input
                  id="joinPassword"
                  type="text"
                  placeholder="XXXXXXXXXX"
                  value={joinPassword}
                  onChange={(e) => setJoinPassword(e.target.value.toUpperCase())}
                  disabled={loading}
                  className="font-mono h-11"
                />
                <p className="text-[11px] text-muted-foreground/70 flex items-center gap-1.5">
                  <Lock className="h-3 w-3" />
                  {t('org.password_location')}
                </p>
              </div>
              <Button onClick={handleJoin} disabled={loading || !siemId.trim() || !joinPassword.trim()} className="w-full h-11 gap-2 font-medium">
                {loading ? (
                  <span className="flex items-center gap-2">
                    <span className="h-4 w-4 border-2 border-primary-foreground/30 border-t-primary-foreground rounded-full animate-spin" />
                    {t('common.sending')}
                  </span>
                ) : (
                  <>
                    <UserPlus className="h-4 w-4" />
                    {t('org.send_request')}
                  </>
                )}
              </Button>
            </div>
          </div>
        )}

        <div className="text-center">
          <button
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground/60 hover:text-muted-foreground transition-colors"
          >
            <LogOut className="h-3 w-3" />
            {t('common.sign_out')}
          </button>
        </div>
      </div>
    </div>
  );
}
