import { useState } from "react";
import { Link } from "react-router-dom";
import { DeviceMobile } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ThemeToggle } from "@/components/ThemeToggle";
import { OtpCodeInput } from "@/components/auth/OtpCodeInput";
import { useAuth } from "@/hooks/useAuth";
import { useLanguage } from "@/contexts/LanguageContext";
import { useToast } from "@/hooks/use-toast";

/**
 * Segundo paso del login cuando la cuenta tiene 2FA: la sesión existe (AAL1)
 * pero el panel no se muestra hasta que el código la sube a AAL2.
 */
export default function MfaChallenge() {
  const { t } = useLanguage();
  const { toast } = useToast();
  const { user, verifyMfa, signOut } = useAuth();
  const [code, setCode] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const submit = async (value: string) => {
    if (value.length !== 6 || isLoading) return;
    setIsLoading(true);
    const { error } = await verifyMfa(value);
    setIsLoading(false);
    if (error) {
      setCode("");
      toast({ title: t("mfa.wrong_code_title"), description: t("mfa.wrong_code_desc"), variant: "destructive" });
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="flex items-center justify-between px-6 py-5 sm:px-10">
        <Link to="/" className="flex items-center gap-2.5" aria-label="SIEM WordPress">
          <img src="/logo.svg" alt="" className="h-7 w-auto dark:hidden" />
          <img src="/logo-white.svg" alt="" className="hidden h-7 w-auto dark:block" />
          <span className="text-base font-medium text-foreground">SIEM WordPress</span>
        </Link>
        <ThemeToggle />
      </header>

      <main className="flex flex-1 justify-center px-6 pb-16 pt-6 sm:items-center sm:pt-0">
        <div className="w-full max-w-[380px]" data-testid="mfa-challenge">
          <div className="mb-6 inline-flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-primary-soft text-primary">
            <DeviceMobile className="h-6 w-6" />
          </div>
          <h1 className="text-foreground">{t("mfa.title")}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{t("mfa.subtitle")}</p>
          {user?.email && <p className="mt-1 text-sm text-muted-foreground">{user.email}</p>}

          <form
            className="mt-8 space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(code);
            }}
          >
            <div className="space-y-3">
              <Label className="block text-center">{t("mfa.code_label")}</Label>
              <OtpCodeInput value={code} onChange={setCode} onComplete={submit} disabled={isLoading} autoFocus ariaLabel={t("mfa.code_label")} />
            </div>
            <Button type="submit" className="w-full" disabled={isLoading || code.length !== 6}>
              {isLoading ? t("mfa.verifying") : t("mfa.verify")}
            </Button>
          </form>

          <p className="mt-8 text-sm text-muted-foreground">
            {t("mfa.lost_device")}{" "}
            <button type="button" onClick={() => void signOut()} className="text-primary underline-offset-4 hover:underline">
              {t("mfa.use_another_account")}
            </button>
          </p>
        </div>
      </main>
    </div>
  );
}
