import { useState } from "react";
import { useReportTemplates } from "@/hooks/useReportTemplates";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Plus, DotsThreeVertical as MoreVertical, Copy, Pencil, Trash as Trash2, Layout as LayoutTemplate, MagnifyingGlass as Search, Calendar, Globe, StackSimple as Layers } from "@phosphor-icons/react";
import { toast } from "sonner";
import { ReportTemplate } from "@/types/reports";
import TemplateEditor from "./TemplateEditor";
import { format } from "date-fns";
import { es, enUS } from "date-fns/locale";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useLanguage } from "@/contexts/LanguageContext";

export default function ReportTemplatesList() {
  const { templates, loading, createTemplate, updateTemplate, deleteTemplate, duplicateTemplate, countDependentAutomations } = useReportTemplates();
  const [editingTemplate, setEditingTemplate] = useState<ReportTemplate | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [dependentCount, setDependentCount] = useState(0);
  const [search, setSearch] = useState("");
  const { t, language } = useLanguage();
  const loc = language === 'es' ? es : enUS;

  const filteredTemplates = templates.filter(t => {
    if (!search) return true;
    const q = search.toLowerCase();
    return t.name.toLowerCase().includes(q) || (t.company_name || '').toLowerCase().includes(q) || (t.description || '').toLowerCase().includes(q);
  });

  const handleCreate = () => {
    setEditingTemplate(null);
    setIsCreating(true);
  };

  const handleEdit = (template: ReportTemplate) => {
    setEditingTemplate(template);
    setIsCreating(true);
  };

  const handleDuplicate = async (id: string) => {
    try {
      await duplicateTemplate(id);
      toast.success(t('rtl.duplicated'));
    } catch {
      toast.error(t('rtl.duplicate_error'));
    }
  };

  const askDelete = async (id: string) => {
    setDeleteId(id);
    setDependentCount(0);
    try {
      setDependentCount(await countDependentAutomations(id));
    } catch {
      // Si el conteo falla, el diálogo sale sin el aviso concreto.
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    try {
      await deleteTemplate(deleteId);
      toast.success(t('rtl.deleted'));
    } catch {
      toast.error(t('rtl.delete_error'));
    } finally {
      setDeleteId(null);
    }
  };

  if (isCreating) {
    return (
      <TemplateEditor
        template={editingTemplate}
        onSave={async (data) => {
          try {
            if (editingTemplate) {
              await updateTemplate(editingTemplate.id, data);
              toast.success(t('rtl.updated'));
            } else {
              await createTemplate(data);
              toast.success(t('rtl.created'));
            }
            setIsCreating(false);
            setEditingTemplate(null);
          } catch {
            toast.error(t('rtl.save_error'));
          }
        }}
        onCancel={() => {
          setIsCreating(false);
          setEditingTemplate(null);
        }}
      />
    );
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="flex justify-between items-center">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-9 w-36" />
        </div>
        {[1, 2, 3].map(i => (
          <Skeleton key={i} className="h-20 w-full rounded-lg" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <h2 className="text-lg font-semibold text-foreground">{t('rtl.title')}</h2>
          <p className="text-sm text-muted-foreground">{"\n"}</p>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-56">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder={t('rtl.search')}
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="pl-9 h-9"
            />
          </div>
          <Button onClick={handleCreate} size="sm" className="gap-2 shrink-0">
            <Plus className="h-4 w-4" />
            {t('rtl.new_template')}
          </Button>
        </div>
      </div>

      {templates.length === 0 ? (
        <Card className="flex flex-col items-center justify-center py-16 text-center">
          <div className="w-14 h-14 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center mb-4">
            <LayoutTemplate className="h-7 w-7 text-primary" />
          </div>
          <h3 className="text-base font-semibold text-foreground mb-1">{t('rtl.no_templates')}</h3>
          <p className="text-sm text-muted-foreground max-w-sm mb-4">
            {t('rtl.no_templates_desc')}
          </p>
          <Button onClick={handleCreate} size="sm" className="gap-2">
            <Plus className="h-4 w-4" />
            {t('rtl.create_template')}
          </Button>
        </Card>
      ) : filteredTemplates.length === 0 ? (
        <Card className="flex flex-col items-center justify-center py-12 text-center">
          <Search className="h-8 w-8 text-muted-foreground mb-3" />
          <h3 className="text-sm font-semibold text-foreground">{t('rtl.no_results')}</h3>
          <p className="text-xs text-muted-foreground">{language === 'es' ? `No se encontraron plantillas con "${search}".` : `No templates found matching "${search}".`}</p>
        </Card>
      ) : (
        <div className="space-y-2">
          {filteredTemplates.map(template => (
            <Card
              key={template.id}
              className="p-4 hover:shadow-md transition-shadow cursor-pointer group"
              onClick={() => handleEdit(template)}
            >
              <div className="flex items-center gap-4">
                <div
                  className="w-10 h-10 rounded-lg flex items-center justify-center text-white text-sm font-bold shrink-0"
                  style={{ backgroundColor: template.primary_color }}
                >
                  {template.name.charAt(0).toUpperCase()}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-foreground truncate">{template.name}</h3>
                    {template.is_default && (
                      <Badge className="text-[10px] bg-primary/10 text-primary border-primary/20 shrink-0">
                        {t('rtl.default')}
                      </Badge>
                    )}
                  </div>
                  {template.description && (
                    <p className="text-xs text-muted-foreground truncate mt-0.5">{template.description}</p>
                  )}
                </div>

                <div className="hidden md:flex items-center gap-3 text-xs text-muted-foreground shrink-0">
                  {template.company_name && (
                    <span className="truncate max-w-[120px]">{template.company_name}</span>
                  )}
                  <div className="flex items-center gap-1">
                    <Layers className="h-3 w-3" />
                    {Array.isArray(template.sections) ? template.sections.filter(s => s.enabled).length : '—'}
                  </div>
                  <div className="flex items-center gap-1">
                    <Globe className="h-3 w-3" />
                    {template.language === 'es' ? 'ES' : 'EN'}
                  </div>
                  <div className="flex items-center gap-1">
                    <Calendar className="h-3 w-3" />
                    {format(new Date(template.updated_at), "d MMM yy", { locale: loc })}
                  </div>
                </div>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                    <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0">
                      <MoreVertical className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={(e) => { e.stopPropagation(); handleEdit(template); }}>
                      <Pencil className="h-4 w-4 mr-2" /> {t('rtl.edit')}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={(e) => { e.stopPropagation(); handleDuplicate(template.id); }}>
                      <Copy className="h-4 w-4 mr-2" /> {t('rtl.duplicate')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="text-destructive"
                      onClick={(e) => { e.stopPropagation(); askDelete(template.id); }}
                    >
                      <Trash2 className="h-4 w-4 mr-2" /> {t('rtl.delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </Card>
          ))}
        </div>
      )}

      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('rtl.delete_confirm')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('rtl.delete_desc')}
              {dependentCount > 0 && (
                <span className="mt-3 block font-medium text-destructive">
                  {(language === 'es'
                    ? `Atención: esta plantilla la usan ${dependentCount} automatización(es). Al borrarla se eliminarán también esas automatizaciones y dejarán de generarse sus informes.`
                    : `Warning: this template is used by ${dependentCount} automation(s). Deleting it will also delete those automations and their reports will stop being generated.`)}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('rtl.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {t('rtl.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}