import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Eye, EyeSlash as EyeOff } from "@phosphor-icons/react";
import { useState } from "react";
import { useProfile } from "@/hooks/useProfile";
import { toast } from "@/hooks/use-toast";
import { useLanguage } from "@/contexts/LanguageContext";

const passwordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).refine(password => /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password)),
  confirmPassword: z.string().min(1)
}).refine(data => data.newPassword === data.confirmPassword, { path: ["confirmPassword"] });

type PasswordFormData = z.infer<typeof passwordSchema>;

export function PasswordManager() {
  const { changePassword, loading } = useProfile();
  const { t } = useLanguage();
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const form = useForm<PasswordFormData>({ resolver: zodResolver(passwordSchema), defaultValues: { currentPassword: "", newPassword: "", confirmPassword: "" } });

  const onSubmit = async (data: PasswordFormData) => {
    try {
      const { error } = await changePassword(data);
      if (error) {
        toast({ title: t('common.error'), description: error.message || t('pwd.error'), variant: "destructive" });
      } else {
        form.reset();
        toast({ title: t('pwd.updated'), description: t('pwd.updated_desc') });
      }
    } catch {
      toast({ title: t('pwd.unexpected_error'), description: t('pwd.unexpected_error_desc'), variant: "destructive" });
    }
  };

  const getPasswordStrength = (password: string) => {
    let strength = 0;
    const checks = { length: password.length >= 8, lowercase: /[a-z]/.test(password), uppercase: /[A-Z]/.test(password), number: /\d/.test(password), special: /[!@#$%^&*(),.?":{}|<>]/.test(password) };
    if (checks.length) strength++; if (checks.lowercase) strength++; if (checks.uppercase) strength++; if (checks.number) strength++; if (checks.special) strength++;
    return { score: strength, text: strength < 2 ? t('password.weak') : strength < 4 ? t('password.medium') : t('password.strong'), color: strength < 2 ? "text-destructive" : strength < 4 ? "text-warning" : "text-success", checks };
  };

  const getPasswordRequirements = (password: string) => {
    const { checks } = getPasswordStrength(password);
    return [
      { met: checks.length, text: t('password.min_8_chars') },
      { met: checks.lowercase, text: t('password.lowercase') },
      { met: checks.uppercase, text: t('password.uppercase') },
      { met: checks.number, text: t('password.number') },
      { met: checks.special, text: t('password.special') }
    ];
  };

  const newPasswordValue = form.watch("newPassword");
  const passwordStrength = getPasswordStrength(newPasswordValue || "");

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-foreground">{t('pwd.change_password')}</h3>
      </div>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="currentPassword" className="text-xs">{t('pwd.current')}</Label>
          <div className="relative">
            <Input id="currentPassword" type={showCurrentPassword ? "text" : "password"} {...form.register("currentPassword")} placeholder={t('pwd.current')} className="pr-10" />
            <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2" onClick={() => setShowCurrentPassword(!showCurrentPassword)}>
              {showCurrentPassword ? <EyeOff className="h-3.5 w-3.5 text-muted-foreground" /> : <Eye className="h-3.5 w-3.5 text-muted-foreground" />}
            </button>
          </div>
          {form.formState.errors.currentPassword && <p className="text-xs text-destructive">{form.formState.errors.currentPassword.message}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="newPassword" className="text-xs">{t('pwd.new')}</Label>
          <div className="relative">
            <Input id="newPassword" type={showNewPassword ? "text" : "password"} {...form.register("newPassword")} placeholder={t('pwd.new')} className="pr-10" />
            <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2" onClick={() => setShowNewPassword(!showNewPassword)}>
              {showNewPassword ? <EyeOff className="h-3.5 w-3.5 text-muted-foreground" /> : <Eye className="h-3.5 w-3.5 text-muted-foreground" />}
            </button>
          </div>
          {newPasswordValue && (
            <div className="space-y-2 mt-2">
              <div className="flex items-center gap-2">
                <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                  <div className={`h-full transition-all ${passwordStrength.score < 2 ? "bg-destructive" : passwordStrength.score < 4 ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${(passwordStrength.score / 5) * 100}%` }} />
                </div>
                <span className={`text-[11px] font-medium ${passwordStrength.color}`}>{passwordStrength.text}</span>
              </div>
              <div className="grid grid-cols-1 gap-0.5">
                {getPasswordRequirements(newPasswordValue).map((req, index) => (
                  <div key={index} className="flex items-center gap-1.5 text-[11px]">
                    <span className={req.met ? "text-emerald-500" : "text-muted-foreground/50"}>{req.met ? "✓" : "·"}</span>
                    <span className={req.met ? "text-foreground" : "text-muted-foreground"}>{req.text}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {form.formState.errors.newPassword && <p className="text-xs text-destructive">{form.formState.errors.newPassword.message}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="confirmPassword" className="text-xs">{t('pwd.confirm')}</Label>
          <div className="relative">
            <Input id="confirmPassword" type={showConfirmPassword ? "text" : "password"} {...form.register("confirmPassword")} placeholder={t('pwd.confirm')} className="pr-10" />
            <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2" onClick={() => setShowConfirmPassword(!showConfirmPassword)}>
              {showConfirmPassword ? <EyeOff className="h-3.5 w-3.5 text-muted-foreground" /> : <Eye className="h-3.5 w-3.5 text-muted-foreground" />}
            </button>
          </div>
          {form.formState.errors.confirmPassword && <p className="text-xs text-destructive">{form.formState.errors.confirmPassword.message}</p>}
        </div>
        <div className="flex justify-end pt-2">
          <Button type="submit" disabled={loading} size="sm">{loading ? t('pwd.saving') : t('pwd.change_password')}</Button>
        </div>
      </form>
    </div>
  );
}
