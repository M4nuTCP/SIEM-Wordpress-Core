import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import OrganizationSetup from '@/pages/OrganizationSetup';
import PendingApproval from '@/pages/PendingApproval';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { useLanguage } from '@/contexts/LanguageContext';

export function OrganizationGuard({ children }: { children: React.ReactNode }) {
  const { profile, loading, user, refreshProfile } = useAuth();
  const { t } = useLanguage();
  const [checkingJoinStatus, setCheckingJoinStatus] = useState(true);
  const [hasPendingRequest, setHasPendingRequest] = useState(false);

  useEffect(() => {
    if (loading) return;
    
    if (!user || !profile) {
      setCheckingJoinStatus(false);
      return;
    }

    if (profile.organization_id) {
      setCheckingJoinStatus(false);
      return;
    }

    // Check for pending join requests
    const checkRequests = async () => {
      try {
        const { data } = await (supabase.from as any)('join_requests')
          .select('status')
          .eq('user_id', user.id)
          .eq('status', 'pending')
          .limit(1);

        setHasPendingRequest(!!(data && data.length > 0));
      } catch (e) {
        console.error('Error checking join requests:', e);
      }
      setCheckingJoinStatus(false);
    };

    checkRequests();
  }, [profile, loading, user]);

  if (loading || checkingJoinStatus) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <LoadingSpinner brand message={t('common.loading')} />
      </div>
    );
  }

  if (profile && !profile.organization_id) {
    if (hasPendingRequest) {
      return (
        <PendingApproval 
          onCancel={() => setHasPendingRequest(false)} 
          onApproved={() => refreshProfile()}
        />
      );
    }
    return (
      <OrganizationSetup 
        onRequestSent={() => setHasPendingRequest(true)} 
        onOrganizationCreated={() => refreshProfile()} 
      />
    );
  }

  return <>{children}</>;
}
