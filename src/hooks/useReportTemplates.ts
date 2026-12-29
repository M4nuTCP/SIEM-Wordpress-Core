import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { ReportTemplate, DEFAULT_SECTIONS } from '@/types/reports';
import { toast } from 'sonner';
import { isRecoverableFetchError } from '@/utils/recoverableFetchError';
import i18n from '@/i18n';

export function useReportTemplates() {
  const [templates, setTemplates] = useState<ReportTemplate[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchTemplates = useCallback(async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('report_templates')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      setTemplates((data || []) as unknown as ReportTemplate[]);
    } catch (err: any) {
      if (!isRecoverableFetchError(err)) {
        console.error('Error fetching templates:', err);
        toast.error(i18n.t('report_hook.load_templates_error', { ns: 'common' }));
      }
      setTemplates([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchTemplates(); }, [fetchTemplates]);

  const createTemplate = async (template: Partial<ReportTemplate>) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error(i18n.t('auth_err.not_signed_in', { ns: 'auth' }));

    const { data: profile } = await supabase
      .from('profiles')
      .select('organization_id')
      .eq('user_id', user.id)
      .single();

    const { data, error } = await supabase
      .from('report_templates')
      .insert({
        user_id: user.id,
        organization_id: profile?.organization_id,
        name: template.name || i18n.t('rtl.new_template', { ns: 'reports' }),
        description: template.description || null,
        logo_url: template.logo_url || null,
        company_name: template.company_name || null,
        primary_color: template.primary_color || '#0F172A',
        secondary_color: template.secondary_color || '#325FE8',
        footer_text: template.footer_text || null,
        cover_title: template.cover_title || null,
        cover_subtitle: template.cover_subtitle || null,
        language: template.language || (i18n.language?.startsWith('es') ? 'es' : 'en'),
        date_format: template.date_format || 'dd/MM/yyyy',
        sections: JSON.parse(JSON.stringify(template.sections || DEFAULT_SECTIONS)),
        custom_observations: template.custom_observations || null,
      } as any)
      .select()
      .single();

    if (error) throw error;
    await fetchTemplates();
    return data as unknown as ReportTemplate;
  };

  const updateTemplate = async (id: string, updates: Partial<ReportTemplate>) => {
    const updateData: any = { ...updates };
    if (updates.sections) {
      updateData.sections = JSON.parse(JSON.stringify(updates.sections));
    }
    delete updateData.id;
    delete updateData.user_id;
    delete updateData.organization_id;
    delete updateData.created_at;
    delete updateData.updated_at;

    const { error } = await supabase
      .from('report_templates')
      .update(updateData)
      .eq('id', id);

    if (error) throw error;
    await fetchTemplates();
  };

  // Cuántas automatizaciones usan esta plantilla. La FK template_id es
  // ON DELETE CASCADE, así que borrar la plantilla borra estas automatizaciones:
  // la UI avisa antes con este conteo.
  const countDependentAutomations = async (id: string): Promise<number> => {
    const { count, error } = await supabase
      .from('report_automations')
      .select('*', { count: 'exact', head: true })
      .eq('template_id', id);
    if (error) throw error;
    return count || 0;
  };

  const deleteTemplate = async (id: string) => {
    const { error } = await supabase
      .from('report_templates')
      .delete()
      .eq('id', id);

    if (error) throw error;
    await fetchTemplates();
  };

  const duplicateTemplate = async (id: string) => {
    const original = templates.find(t => t.id === id);
    if (!original) return;

    return createTemplate({
      ...original,
      name: i18n.t('report_hook.copy_name', { ns: 'common', name: original.name }),
      is_default: false,
    });
  };

  return { templates, loading, createTemplate, updateTemplate, deleteTemplate, duplicateTemplate, countDependentAutomations, refetch: fetchTemplates };
}
