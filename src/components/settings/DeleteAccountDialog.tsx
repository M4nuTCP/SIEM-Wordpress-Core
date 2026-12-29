import { useState } from "react";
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

interface DeleteAccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface FunctionErrorLike {
  message?: string;
  context?: {
    json?: () => Promise<{ error?: string; message?: string }>;
  };
}

export function DeleteAccountDialog({ open, onOpenChange }: DeleteAccountDialogProps) {
  const [confirmation, setConfirmation] = useState("");
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();
  const navigate = useNavigate();
  const { user, profile, isAdmin, signOut } = useAuth();
  const { t } = useLanguage();

  const email = user?.email || profile?.email || "";
  const expectedText = email ? `${t("delete_account.confirmation_prefix")} ${email}` : "";
  const adminHasOrganization = isAdmin && !!profile?.organization_id;
  const isValid = !adminHasOrganization && !!expectedText && confirmation === expectedText;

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
    return functionError.message || t("common.error");
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setConfirmation("");
    }
    onOpenChange(nextOpen);
  };

  const handleDelete = async () => {
    if (!isValid) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("delete-account", {
        body: { confirmation },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      toast({ title: t("delete_account.deleted"), description: t("delete_account.deleted_desc") });
      handleOpenChange(false);
      try {
        await signOut();
      } finally {
        navigate("/login", { replace: true });
      }
    } catch (err: unknown) {
      const description = await extractFunctionError(err);
      toast({ title: t("common.error"), description, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogContent className="max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            {t("delete_account.title")}
          </AlertDialogTitle>
          <AlertDialogDescription className="space-y-3 text-left">
            <p dangerouslySetInnerHTML={{ __html: t("delete_account.irreversible") }} />
            {adminHasOrganization ? (
              <p className="text-sm font-medium text-destructive">
                {t("delete_account.admin_blocked")}
              </p>
            ) : (
              <>
                <p className="text-sm font-medium mt-4">
                  {t("delete_account.type_confirmation")}
                </p>
                <code className="block text-xs bg-muted p-2 rounded break-all select-none pointer-events-none">
                  {expectedText}
                </code>
                <Input
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                  placeholder={t("delete_account.placeholder")}
                  className="mt-2"
                />
              </>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={loading}>{t("common.cancel")}</AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={handleDelete}
            disabled={!isValid || loading}
          >
            {loading ? t("delete_account.deleting") : t("delete_account.delete")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
