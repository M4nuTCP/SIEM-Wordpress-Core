import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { CircleNotch as Loader2, Eye, EyeSlash as EyeOff, Shield } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { useLanguage } from "@/contexts/LanguageContext";

const ResetPassword = () => {
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [validToken, setValidToken] = useState(false);
  const navigate = useNavigate();
  const { t } = useLanguage();

  const passwordSchema = z.object({
    newPassword: z.string()
      .min(8, t('password.min_8_chars'))
      .refine((password) => {
        return /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password);
      }, t('password.min_8_chars')),
    confirmPassword: z.string().min(1, t('reset.confirm_password'))
  }).refine(data => data.newPassword === data.confirmPassword, {
    message: t('users.passwords_dont_match'),
    path: ["confirmPassword"]
  });

  type PasswordFormData = z.infer<typeof passwordSchema>;

  const form = useForm<PasswordFormData>({
    resolver: zodResolver(passwordSchema),
    defaultValues: {
      newPassword: "",
      confirmPassword: ""
    }
  });

  useEffect(() => {
    // Con PKCE la sesión de recuperación solo existe si el ?code= del enlace se
    // canjeó en este navegador; un #type=recovery suelto no basta.
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) {
        setValidToken(true);
      }
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY" || event === "SIGNED_IN") {
        setValidToken(true);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  const getPasswordStrength = (password: string) => {
    let strength = 0;
    const checks = {
      length: password.length >= 8,
      lowercase: /[a-z]/.test(password),
      uppercase: /[A-Z]/.test(password),
      number: /\d/.test(password),
      special: /[!@#$%^&*(),.?":{}|<>]/.test(password)
    };
    if (checks.length) strength++;
    if (checks.lowercase) strength++;
    if (checks.uppercase) strength++;
    if (checks.number) strength++;
    if (checks.special) strength++;
    return {
      score: strength,
      text: strength < 2 ? t('password.weak') : strength < 4 ? t('password.medium') : t('password.strong'),
      color: strength < 2 ? "text-destructive" : strength < 4 ? "text-warning" : "text-success",
      checks
    };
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

  const onSubmit = async (data: PasswordFormData) => {
    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({
        password: data.newPassword,
      });
      if (error) throw error;
      await supabase.auth.signOut();
      toast({
        title: t('reset.success'),
        description: t('reset.success_desc'),
      });
      form.reset();
      setTimeout(() => {
        navigate("/login");
      }, 2000);
    } catch (error: any) {
      console.error("Error resetting password:", error);
      toast({
        title: t('common.error'),
        description: t('reset.error_desc'),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const newPasswordValue = form.watch("newPassword");
  const passwordStrength = getPasswordStrength(newPasswordValue || "");

  if (!validToken) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle className="text-2xl font-bold text-center">
              {t('reset.invalid_link')}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-center">
            <p className="text-muted-foreground mb-4">
              {t('reset.invalid_desc')}
            </p>
            <Button 
              onClick={() => navigate("/forgot-password")}
              variant="outline"
              className="w-full"
            >
              {t('reset.request_new')}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-2xl font-bold text-center">
            {t('reset.title')}
          </CardTitle>
          <p className="text-center text-muted-foreground text-sm">
            {t('reset.subtitle')}
          </p>
        </CardHeader>
        <CardContent>
          <Card className="border-secondary/20 bg-primary mb-6">
            <CardHeader className="bg-primary pb-3">
              <CardTitle className="flex items-center gap-2 text-slate-50 text-base">
                <Shield className="h-4 w-4" />
                {t('reset.security_tips')}
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-3">
              <ul className="text-sm space-y-1 text-slate-100">
                <li>• {t('reset.tip_length')}</li>
                <li>• {t('reset.tip_mixed')}</li>
                <li>• {t('reset.tip_special')}</li>
                <li>• {t('reset.tip_personal')}</li>
              </ul>
            </CardContent>
          </Card>

          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="newPassword">{t('reset.new_password')}</Label>
              <div className="relative">
                <Input
                  id="newPassword"
                  type={showNewPassword ? "text" : "password"}
                  {...form.register("newPassword")}
                  placeholder={t('reset.new_password_placeholder')}
                  disabled={loading}
                />
                <button
                  type="button"
                  className="absolute right-3 top-1/2 transform -translate-y-1/2"
                  onClick={() => setShowNewPassword(!showNewPassword)}
                >
                  {showNewPassword ? (
                    <EyeOff className="h-4 w-4 text-muted-foreground" />
                  ) : (
                    <Eye className="h-4 w-4 text-muted-foreground" />
                  )}
                </button>
              </div>

              {newPasswordValue && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                      <div 
                        className={`h-full transition-all ${
                          passwordStrength.score < 2 
                            ? "bg-destructive" 
                            : passwordStrength.score < 4 
                            ? "bg-warning" 
                            : "bg-success"
                        }`} 
                        style={{ width: `${(passwordStrength.score / 5) * 100}%` }} 
                      />
                    </div>
                    <span className={`text-sm font-medium ${passwordStrength.color}`}>
                      {passwordStrength.text}
                    </span>
                  </div>
                  
                  <div className="bg-muted/50 p-3 rounded-md">
                    <p className="text-sm font-medium text-muted-foreground mb-2">{t('common.requirements')}:</p>
                    <div className="grid grid-cols-1 gap-1">
                      {getPasswordRequirements(newPasswordValue).map((req, index) => (
                        <div key={index} className="flex items-center gap-2 text-sm">
                          <span className={req.met ? "text-success" : "text-muted-foreground"}>
                            {req.met ? "✓" : "○"}
                          </span>
                          <span className={req.met ? "text-success" : "text-muted-foreground"}>
                            {req.text}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              
              {form.formState.errors.newPassword && (
                <div className="bg-destructive/10 border border-destructive/20 rounded-md p-3">
                  <p className="text-sm text-destructive font-medium">
                    ❌ {form.formState.errors.newPassword.message}
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="confirmPassword">{t('reset.confirm_password')}</Label>
              <div className="relative">
                <Input
                  id="confirmPassword"
                  type={showConfirmPassword ? "text" : "password"}
                  {...form.register("confirmPassword")}
                  placeholder={t('reset.confirm_placeholder')}
                  disabled={loading}
                />
                <button
                  type="button"
                  className="absolute right-3 top-1/2 transform -translate-y-1/2"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                >
                  {showConfirmPassword ? (
                    <EyeOff className="h-4 w-4 text-muted-foreground" />
                  ) : (
                    <Eye className="h-4 w-4 text-muted-foreground" />
                  )}
                </button>
              </div>
              {form.formState.errors.confirmPassword && (
                <p className="text-sm text-destructive">
                  {form.formState.errors.confirmPassword.message}
                </p>
              )}
            </div>

            <Button 
              type="submit" 
              className="w-full bg-primary hover:bg-primary/90 text-white"
              disabled={loading}
            >
              {loading ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {t('common.updating')}
                </>
              ) : (
                t('reset.submit')
              )}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
};

export default ResetPassword;
