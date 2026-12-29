import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { StackSimple as Layers } from "@phosphor-icons/react";
import { AlertWithMeta } from '@/types/canonical-alerts';
import { useLanguage } from '@/contexts/LanguageContext';

interface CreateGroupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedCount: number;
  selectedAlerts: AlertWithMeta[];
  onConfirm: (name: string, description: string, color: string) => void;
}

export function CreateGroupDialog({ open, onOpenChange, selectedCount, selectedAlerts, onConfirm }: CreateGroupDialogProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const { t } = useLanguage();

  useEffect(() => {
    if (open && selectedAlerts.length > 0) {
      const alertTypeCounts = selectedAlerts.reduce((acc, alert) => { const summary = alert.summary || alert.event_type; acc[summary] = (acc[summary] || 0) + 1; return acc; }, {} as Record<string, number>);
      const nameParts = Object.entries(alertTypeCounts).sort((a, b) => b[1] - a[1]).map(([type, count]) => `${count}x ${type}`);
      setName(nameParts.join(' - '));
      const totalAlerts = selectedAlerts.length;
      const uniqueTypes = Object.keys(alertTypeCounts).length;
      const severityCounts = selectedAlerts.reduce((acc, alert) => { acc[alert.severity] = (acc[alert.severity] || 0) + 1; return acc; }, {} as Record<string, number>);
      const severityText = Object.entries(severityCounts).map(([sev, count]) => `${count} ${sev}`).join(', ');
      const ipCounts = selectedAlerts.reduce((acc, alert) => { const ip = alert.source?.ip; if (ip) { acc[ip] = (acc[ip] || 0) + 1; } return acc; }, {} as Record<string, number>);
      const uniqueIPs = Object.keys(ipCounts).length;
      const topIPs = Object.entries(ipCounts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([ip, count]) => count > 1 ? `${ip} (${count}x)` : ip);
      let ipText = '';
      if (uniqueIPs > 0) {
        if (uniqueIPs === 1) { ipText = ` ${t('grp.origin')} ${topIPs[0]}.`; }
        else if (uniqueIPs <= 3) { ipText = ` ${t('grp.origins')} ${topIPs.join(', ')}.`; }
        else { ipText = ` ${t('grp.top_origins')} ${topIPs.join(', ')} ${t('grp.and_n_more').replace('{n}', String(uniqueIPs - 3))}.`; }
      }
      const generatedDescription = `${totalAlerts} alert${totalAlerts > 1 ? 's' : ''}, ${uniqueTypes} type${uniqueTypes > 1 ? 's' : ''}: ${severityText}.${ipText}`;
      setDescription(generatedDescription);
    }
  }, [open, selectedAlerts, t]);

  const handleConfirm = () => { if (!name.trim()) return; onConfirm(name, description, '#3b82f6'); setName(''); setDescription(''); };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Layers className="h-5 w-5" />{t('grp.create_manual')}</DialogTitle>
          <DialogDescription>{t('grp.group_desc').replace('{n}', String(selectedCount))}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="name">{t('grp.group_name')}</Label>
            <Input id="name" placeholder={t('grp.group_name_placeholder')} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="description">{t('grp.description_optional')}</Label>
            <Textarea id="description" placeholder={t('grp.description_placeholder')} value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('um.cancel')}</Button>
          <Button onClick={handleConfirm} disabled={!name.trim()} className="bg-primary hover:bg-primary-hover"><Layers className="h-4 w-4 mr-2" />{t('grp.create')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
