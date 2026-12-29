import { useState, useEffect } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Warning as AlertTriangle } from "@phosphor-icons/react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { useLanguage } from "@/contexts/LanguageContext";
import { useNavigate } from "react-router-dom";

interface DeleteSIEMDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface FunctionErrorLike {
  message?: string;
  context?: {
    json?: () => Promise<{ error?: string; message?: string }>;
  };
}

export function DeleteSIEMDialog({ open, onOpenChange }: DeleteSIEMDialogProps) {
  const [siemId, setSiemId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();
  const navigate = useNavigate();
  const { profile, refreshProfile } = useAuth();
  const { t } = useLanguage();

  useEffect(() => {
    if (open && profile?.organization_id) {
      supabase
        .from("organizations")
        .select("siem_id")
        .eq("id", profile.organization_id)
        .single()
        .then(({ data }) => {
          if (data) setSiemId(data.siem_id);
        });
    }
  }, [open, profile?.organization_id]);

  const expectedText = siemId ? `${t('delete_siem.confirmation_prefix')} ${siemId}` : "";
  const isValid = confirmation === expectedText;

  const extractFunctionError = async (err: unknown) => {
    const functionError = err as FunctionErrorLike;
    if (functionError.context && typeof functionError.context.json === "function") {
      try {
        const body = await functionError.context.json();
        return body?.error || body?.message || functionError.message;
      } catch {
        return functionError.message;
      }
    }
    return functionError.message || t('common.error');
  };

  const handleDelete = async () => {
    if (!isValid) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("delete-organization", {
        body: { confirmation },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      toast({ title: t('delete_siem.deleted'), description: t('delete_siem.deleted_desc') });
      onOpenChange(false);
      await refreshProfile();
      navigate("/app", { replace: true });
    } catch (err: unknown) {
      const description = await extractFunctionError(err);
      toast({ title: t('common.error'), description, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            {t('delete_siem.title')}
          </AlertDialogTitle>
          <AlertDialogDescription className="space-y-3 text-left">
            <p dangerouslySetInnerHTML={{ __html: t('delete_siem.irreversible') }} />
            <p className="text-sm text-muted-foreground">
              {t('delete_siem.admin_note')}
            </p>
            <p className="text-sm font-medium mt-4">
              {t('delete_siem.type_confirmation')}
            </p>
            <code className="block text-xs bg-muted p-2 rounded break-all select-none pointer-events-none">
              {expectedText}
            </code>
            <Input
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
              placeholder={t('delete_siem.placeholder')}
              className="mt-2"
            />
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={loading}>{t('common.cancel')}</AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={handleDelete}
            disabled={!isValid || loading}
          >
            {loading ? t('delete_siem.deleting') : t('delete_siem.delete_org')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
