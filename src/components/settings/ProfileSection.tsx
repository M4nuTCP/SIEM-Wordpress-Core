import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ProfileInfoEditor } from "@/components/profile/ProfileInfoEditor";
import { DeleteSIEMDialog } from "@/components/settings/DeleteSIEMDialog";
import { DeleteAccountDialog } from "@/components/settings/DeleteAccountDialog";
import { SecuritySection } from "@/components/settings/SecuritySection";
import { PreferencesSection } from "@/components/settings/PreferencesSection";
import { useLanguage } from "@/contexts/LanguageContext";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { Trash as Trash2, DoorOpen } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";

export function ProfileSection() {
  const { t } = useLanguage();
  const { isAdmin, userRole, profile, refreshProfile } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [showDeleteSIEM, setShowDeleteSIEM] = useState(false);
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const hasOrganization = !!profile?.organization_id;
  const canLeaveOrDelete = hasOrganization && (isAdmin || userRole === 'siem_manager');

  const handleLeaveSIEM = async () => {
    const confirmed = window.confirm(t('profile.leave_confirm'));
    if (!confirmed) return;
    try {
      const { data, error } = await supabase.functions.invoke('leave-organization');
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: t('profile.left_org') });
      await refreshProfile();
      navigate("/app", { replace: true });
    } catch (err: unknown) {
      const description = err instanceof Error ? err.message : t('common.error');
      toast({ title: t('common.error'), description, variant: 'destructive' });
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-border bg-card p-5">
        <ProfileInfoEditor />
      </div>

      {/* Seguridad y Preferencias viven dentro de Perfil. */}
      <section id="security" className="space-y-3 pt-2">
        <h2 className="text-base font-medium text-foreground">{t('settings.tab.security')}</h2>
        <SecuritySection />
      </section>

      <section id="preferences" className="space-y-3 pt-2">
        <h2 className="text-base font-medium text-foreground">{t('settings.tab.preferences')}</h2>
        <PreferencesSection />
      </section>

      {hasOrganization && (
        <div className="rounded-lg border border-destructive/20 p-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted-foreground">
              {canLeaveOrDelete
                ? (isAdmin ? t('profile.delete_siem_desc') : t('profile.leave_siem_desc'))
                : t('profile.role_unavailable_desc')}
            </p>
            <Button
              variant="destructive"
              size="sm"
              onClick={isAdmin ? () => setShowDeleteSIEM(true) : handleLeaveSIEM}
              disabled={!canLeaveOrDelete}
            >
              {isAdmin ? (
                <><Trash2 className="h-3.5 w-3.5 mr-1.5" />{t('profile.delete_siem')}</>
              ) : !canLeaveOrDelete ? (
                <>{t('profile.role_unavailable')}</>
              ) : (
                <><DoorOpen className="h-3.5 w-3.5 mr-1.5" />{t('profile.leave_siem')}</>
              )}
            </Button>
          </div>
        </div>
      )}

      <div className="rounded-lg border border-destructive/20 p-4">
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            {t('profile.delete_account_desc')}
          </p>
          <Button
            variant="destructive"
            size="sm"
            onClick={() => setShowDeleteAccount(true)}
          >
            <Trash2 className="h-3.5 w-3.5 mr-1.5" />
            {t('profile.delete_account')}
          </Button>
        </div>
      </div>

      <DeleteSIEMDialog open={showDeleteSIEM} onOpenChange={setShowDeleteSIEM} />
      <DeleteAccountDialog open={showDeleteAccount} onOpenChange={setShowDeleteAccount} />
    </div>
  );
}
