import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { ArrowLeft, CircleNotch as Loader2 } from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { useLanguage } from "@/contexts/LanguageContext";

const ForgotPassword = () => {
  const { t } = useLanguage();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [emailSent, setEmailSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) {
      toast({ title: t('common.error'), description: t('forgot.enter_email'), variant: "destructive" });
      return;
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw error;
      setEmailSent(true);
      toast({ title: t('forgot.email_sent'), description: t('forgot.email_sent_desc') });
    } catch (error: any) {
      if (error.message?.includes("429") || error.message?.includes("rate")) {
        toast({ title: t('forgot.too_many_attempts'), description: t('forgot.wait'), variant: "destructive" });
      } else {
        toast({ title: t('common.error'), description: t('forgot.send_error'), variant: "destructive" });
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-4">
          <Link to="/login">
            <Button variant="ghost" size="sm" className="mb-2">
              <ArrowLeft className="w-4 h-4 mr-2" />
              {t('auth.back_to_login')}
            </Button>
          </Link>
          <CardTitle className="text-2xl font-bold text-center">{t('forgot.title')}</CardTitle>
          <p className="text-center text-muted-foreground text-sm">{t('forgot.description')}</p>
        </CardHeader>
        <CardContent>
          {emailSent ? (
            <div className="text-center space-y-4">
              <p className="text-muted-foreground">{t('forgot.link_sent')}</p>
              <p className="text-sm text-muted-foreground">{t('forgot.link_expiry')}</p>
              <Link to="/login">
                <Button variant="outline" className="w-full">{t('auth.back_to_login')}</Button>
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input id="email" type="email" placeholder="you@company.example" value={email} onChange={(e) => setEmail(e.target.value)} disabled={loading} />
              </div>
              <Button type="submit" className="w-full bg-primary hover:bg-primary/90 text-white" disabled={loading || !email}>
                {loading ? (<><Loader2 className="mr-2 h-4 w-4 animate-spin" />{t('forgot.sending')}</>) : t('forgot.reset_password')}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default ForgotPassword;