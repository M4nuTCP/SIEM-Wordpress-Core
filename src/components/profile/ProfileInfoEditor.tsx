import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FloppyDisk as Save } from "@phosphor-icons/react";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "@/hooks/use-toast";
import { useLanguage } from "@/contexts/LanguageContext";

const profileSchema = z.object({
  full_name: z.string().min(2),
  company: z.string().optional(),
  position: z.string().optional(),
  phone: z.string().optional()
});
type ProfileFormData = z.infer<typeof profileSchema>;

export function ProfileInfoEditor() {
  const { profile, updateProfile } = useAuth();
  const { t } = useLanguage();
  const form = useForm<ProfileFormData>({
    resolver: zodResolver(profileSchema),
    defaultValues: { full_name: profile?.full_name || "", company: profile?.company || "", position: profile?.position || "", phone: profile?.phone || "" }
  });

  const onSubmit = async (data: ProfileFormData) => {
    const { error } = await updateProfile(data);
    if (error) {
      toast({ title: t('common.error'), description: error.message || t('profile_edit.error'), variant: "destructive" });
    } else {
      toast({ title: t('profile_edit.updated'), description: t('profile_edit.updated_desc') });
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="full_name">{t('profile_edit.full_name')}</Label>
            <Input id="full_name" {...form.register("full_name")} placeholder={t('profile_edit.full_name_placeholder')} />
            {form.formState.errors.full_name && <p className="text-sm text-destructive">{form.formState.errors.full_name.message}</p>}
          </div>
          <div className="space-y-2">
            <Label htmlFor="company">{t('profile_edit.company')}</Label>
            <Input id="company" {...form.register("company")} placeholder={t('profile_edit.company_placeholder')} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="position">{t('profile_edit.position')}</Label>
            <Input id="position" {...form.register("position")} placeholder={t('profile_edit.position_placeholder')} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="phone">{t('profile_edit.phone')}</Label>
            <Input id="phone" type="tel" {...form.register("phone")} placeholder="+1 234 567 890" />
          </div>
        </div>
        <div className="space-y-2">
          <Label>Email</Label>
          <Input value={profile?.email || ""} disabled className="bg-muted" />
        </div>
        <div className="flex justify-end">
          <Button type="submit" className="flex items-center gap-2 bg-primary hover:bg-primary-hover text-white">
            <Save className="h-4 w-4" />{t('profile_edit.save')}
          </Button>
        </div>
      </form>
    </div>
  );
}
