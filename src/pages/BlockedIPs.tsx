import { BlockedIPsManager } from '@/components/security/BlockedIPsManager';
import { GlobalWhitelistPanel } from '@/components/security/GlobalWhitelistPanel';
import { IPReputationPanel } from '@/components/security/IPReputationPanel';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ShieldWarning as ShieldAlert, Shield, Crosshair as Radar } from "@phosphor-icons/react";
import { useLanguage } from '@/contexts/LanguageContext';

export default function BlockedIPs() {
  const { t } = useLanguage();

  return (
    <>
      <div className="space-y-8 w-full px-4 sm:px-6 lg:px-8 xl:px-10 max-w-[1700px] mx-auto">
        <Tabs defaultValue="blocked" className="space-y-4">
          <TabsList className="w-full grid grid-cols-3">
            <TabsTrigger value="blocked" className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4" />
              {t('blocked_ips.blocked_ips')}
            </TabsTrigger>
            <TabsTrigger value="whitelist" className="flex items-center gap-2">
              <Shield className="h-4 w-4" />
              {t('blocked_ips.whitelist')}
            </TabsTrigger>
            <TabsTrigger value="reputation" className="flex items-center gap-2">
              <Radar className="h-4 w-4" />
              {t('blocked_ips.global_reputation')}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="blocked">
            <BlockedIPsManager />
          </TabsContent>
          <TabsContent value="whitelist">
            <GlobalWhitelistPanel />
          </TabsContent>
          <TabsContent value="reputation">
            <IPReputationPanel />
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}
