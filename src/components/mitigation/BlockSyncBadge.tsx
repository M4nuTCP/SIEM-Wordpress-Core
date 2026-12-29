import { Badge } from '@/components/ui/badge';
import { useLanguage } from '@/contexts/LanguageContext';

export function BlockSyncBadge({ status }: { status?: string }) {
  const { t } = useLanguage();
  const key = status === 'applied' || status === 'pending' ? status : 'unknown';
  return <Badge variant="outline">{t(`mrl.sync_${key}`)}</Badge>;
}
