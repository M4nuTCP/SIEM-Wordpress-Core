import React, { useState, useRef, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AlertSilenceRules } from '@/components/siem/AlertSilenceRules';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { Gear as Settings, Upload, FloppyDisk as Save, Bell, Buildings as Building2, Envelope as Mail } from "@phosphor-icons/react";
import { useLanguage } from '@/contexts/LanguageContext';

interface Site {
  id: string;
  name: string;
  domain: string;
  [key: string]: any;
}

interface DomainSettingsProps {
  site: Site;
  onUpdate?: () => void;
}

export function DomainSettings({ site, onUpdate }: DomainSettingsProps) {
  const { t, language } = useLanguage();
  const [heartbeatTimeout,setHeartbeatTimeout]=useState(site.heartbeat_timeout_hours ? String(site.heartbeat_timeout_hours) : '');
  const [name, setName] = useState(site.name);
  const [client, setClient] = useState(site.client || '');
  const [contactEmail, setContactEmail] = useState(site.contact_email || '');
  const [description, setDescription] = useState(site.description || '');
  const [avatarUrl, setAvatarUrl] = useState(site.avatar_url || '');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [showManualUrl, setShowManualUrl] = useState(false);
  const [manualUrl, setManualUrl] = useState('');
  const [delegatedEnabled, setDelegatedEnabled] = useState(true);
  const [delegatedSaving, setDelegatedSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();

  // Carga el estado del kill switch de acceso delegado (ausente = habilitado).
  useEffect(() => {
    let active = true;
    (async () => {
      const { data } = await supabase
        .from('site_configurations')
        .select('config_value')
        .eq('site_id', site.id)
        .eq('config_key', 'delegated_login_enabled')
        .maybeSingle();
      if (active && data) setDelegatedEnabled(data.config_value !== false);
    })();
    return () => { active = false; };
  }, [site.id]);

  const handleToggleDelegated = async (enabled: boolean) => {
    setDelegatedSaving(true);
    const previous = delegatedEnabled;
    setDelegatedEnabled(enabled);
    try {
      const { error } = await supabase
        .from('site_configurations')
        .upsert(
          { site_id: site.id, config_key: 'delegated_login_enabled', config_value: enabled },
          { onConflict: 'site_id,config_key' }
        );
      if (error) throw error;
      toast({
        title: enabled
          ? t('domain.delegated_login.setting_enabled_toast')
          : t('domain.delegated_login.setting_disabled_toast'),
      });
    } catch (error) {
      console.error('Error saving delegated login setting:', error);
      setDelegatedEnabled(previous);
      toast({ title: t('common.error'), description: t('domain.delegated_login.setting_save_error'), variant: 'destructive' });
    } finally {
      setDelegatedSaving(false);
    }
  };

  const handleExtractFavicon = async () => {
    setUploading(true);
    try {
      // Obtener userId actual
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error(t('dom.err_not_authenticated'));

      // Llamar a la edge function para extraer el favicon con múltiples métodos
      const { data, error } = await supabase.functions.invoke('extract-favicon', {
        body: {
          site_id: site.id,
          domain: site.domain,
          user_id: user.id
        }
      });

      if (error) throw error;

      if (data?.success && data?.avatar_url) {
        setAvatarUrl(data.avatar_url);
        setShowManualUrl(false);
        toast({
          title: t('dom.favicon_extracted'),
          description: `${t('dom.extracted_using')} ${data.method}`
        });
      } else {
        throw new Error(data?.message || t('dom.err_favicon_extract_failed'));
      }
    } catch (error: any) {
      console.error('Error extracting favicon:', error);
      setShowManualUrl(true);
      toast({ 
        title: t('dom.favicon_not_found'), 
        description: t('dom.enter_direct_url'), 
        variant: "destructive" 
      });
    } finally {
      setUploading(false);
    }
  };

  const handleManualUrl = async () => {
    if (!manualUrl.trim()) {
      toast({
        title: t('common.error'),
        description: t('dom.enter_valid_url'), 
        variant: "destructive" 
      });
      return;
    }

    setUploading(true);
    try {
      // Validar que la URL sea válida
      new URL(manualUrl);
      
      // Obtener userId actual
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error(t('dom.err_not_authenticated'));

      // Llamar a la edge function con la URL manual
      const { data, error } = await supabase.functions.invoke('extract-favicon', {
        body: {
          site_id: site.id,
          domain: site.domain,
          user_id: user.id,
          manual_url: manualUrl
        }
      });

      if (error) throw error;

      if (data?.success && data?.avatar_url) {
        setAvatarUrl(data.avatar_url);
        setShowManualUrl(false);
        setManualUrl('');
        toast({
          title: t('dom.favicon_extracted'),
          description: t('dom.favicon_manual_extracted')
        });
      } else {
        throw new Error(data?.message || t('dom.err_favicon_extract_failed'));
      }
    } catch (error: any) {
      console.error('Error with manual URL:', error);
      toast({
        title: t('common.error'),
        description: error.message || t('dom.err_favicon_load_url_failed'),
        variant: "destructive" 
      });
    } finally {
      setUploading(false);
    }
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    
    // Lista blanca de extensiones e imágenes permitidas
    const ALLOWED_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'svg'];
    const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'];
    
    // Validar extensión
    const fileExt = file.name.split('.').pop()?.toLowerCase();
    if (!fileExt || !ALLOWED_EXTENSIONS.includes(fileExt)) {
      toast({
        title: t('common.error'),
        description: t('dom.invalid_format'), 
        variant: "destructive" 
      });
      return;
    }
    
    // Validar MIME type
    if (!ALLOWED_MIME_TYPES.includes(file.type)) {
      toast({
        title: t('common.error'),
        description: t('dom.invalid_file_type'), 
        variant: "destructive" 
      });
      return;
    }
    
    // Validar tamaño
    if (file.size > 2 * 1024 * 1024) {
      toast({
        title: t('common.error'),
        description: t('dom.image_too_large'), 
        variant: "destructive" 
      });
      return;
    }
    
    setUploading(true);
    
    try {
      // Obtener userId actual
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error(t('dom.err_not_authenticated'));
      
      // Sanitizar nombre de archivo
      const fileExt = file.name.split('.').pop()?.toLowerCase();
      const sanitizedName = `${site.id}-${Date.now()}.${fileExt}`;
      const filePath = `sites/${user.id}/${sanitizedName}`;
      
      // Subir a Storage
      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(filePath, file, { upsert: true });
      
      if (uploadError) throw uploadError;
      
      // Obtener URL pública
      const { data: { publicUrl } } = supabase.storage
        .from('avatars')
        .getPublicUrl(filePath);
      
      setAvatarUrl(publicUrl);
      toast({ 
        title: t('dom.image_uploaded'), 
        description: t('dom.logo_loaded') 
      });
    } catch (error) {
      console.error('Error uploading image:', error);
      toast({
        title: t('common.error'),
        description: t('dom.upload_error'), 
        variant: "destructive" 
      });
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async () => {
    const timeout=heartbeatTimeout===''?null:Number(heartbeatTimeout);
    if(timeout!==null && (!Number.isInteger(timeout)||timeout<8||timeout>168)){
      toast({title:t('common.error'),description:language==='es'?'El plazo debe estar entre 8 y 168 horas.':'The timeout must be between 8 and 168 hours.',variant:'destructive'});return;
    }
    try {
      setSaving(true);
      
      const { error } = await supabase
        .from('sites')
        .update({
          heartbeat_timeout_hours: timeout,
          name,
          client: client || null,
          contact_email: contactEmail || null,
          avatar_url: avatarUrl || null,
          description: description || null
        })
        .eq('id', site.id);

      if (error) throw error;

      // Disparar evento global para actualizar todos los hooks useSites
      window.dispatchEvent(new CustomEvent('site-updated', { 
        detail: { siteId: site.id } 
      }));

      toast({
        title: t('dom.config_saved'),
        description: t('dom.changes_saved')
      });

      onUpdate?.();
    } catch (error) {
      console.error('Error saving domain settings:', error);
      toast({
        title: t('common.error'),
        description: t('dom.save_error'),
        variant: "destructive"
      });
    } finally {
      setSaving(false);
    }
  };

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .map(word => word[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  };

  return (
    <Tabs defaultValue="config" className="space-y-6">
      <TabsList className="grid w-full grid-cols-2">
        <TabsTrigger value="config" className="flex items-center gap-2">
          <Settings className="h-4 w-4" />
          {t('dom.configuration')}
        </TabsTrigger>
        <TabsTrigger value="silences" className="flex items-center gap-2">
          <Bell className="h-4 w-4" />
          {t('dom.silence_rules')}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="config" className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Settings className="h-5 w-5" />
              {t('dom.domain_configuration')}
            </CardTitle>
            <CardDescription>
              {"\n"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-8">
            {/* Logo Section - Más compacto */}
            <div className="flex items-start gap-4">
              <Avatar className="h-16 w-16">
                <AvatarImage src={avatarUrl} alt={name} />
                <AvatarFallback className="text-lg bg-primary/10 text-primary">
                  {getInitials(name)}
                </AvatarFallback>
              </Avatar>
              
              <div className="space-y-2 flex-1">
                <Label htmlFor="avatar-upload" className="text-sm font-medium">{t('dom.domain_logo')}</Label>
                <div className="flex gap-2 flex-wrap">
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleFileUpload}
                    accept="image/jpeg,image/png,image/webp,image/svg+xml"
                    className="hidden"
                  />
                  <Button 
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                    className="flex items-center gap-2"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {t('dom.upload')}
                  </Button>
                  <Button 
                    variant="outline"
                    size="sm"
                    onClick={handleExtractFavicon}
                    disabled={uploading}
                    className="flex items-center gap-2"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {t('dom.extract')}
                  </Button>
                  {avatarUrl && (
                    <Button 
                      variant="ghost"
                      size="sm"
                      onClick={() => setAvatarUrl('')}
                      disabled={uploading || saving}
                    >
                      {t('dom.remove')}
                    </Button>
                  )}
                </div>
                
                {showManualUrl && (
                  <div className="space-y-2 pt-2">
                    <p className="text-xs text-muted-foreground">
                      {t('dom.manual_url_prompt')}
                    </p>
                    <div className="flex gap-2">
                      <Input
                        placeholder={t('dom.favicon_url_placeholder')}
                        value={manualUrl}
                        onChange={(e) => setManualUrl(e.target.value)}
                        disabled={uploading}
                        className="text-sm"
                      />
                      <Button 
                        size="sm"
                        onClick={handleManualUrl}
                        disabled={uploading || !manualUrl.trim()}
                      >
                        {t('dom.load')}
                      </Button>
                    </div>
                  </div>
                )}
                
                {!showManualUrl && (
                  <p className="text-xs text-muted-foreground">
                    {t('dom.upload_or_extract')}
                  </p>
                )}
              </div>
            </div>

            {/* Domain URL - Read only */}
            <div className="space-y-2">
              <Label className="text-base font-medium">{t('dom.wordpress_url')}</Label>
              <Input
                value={site.domain}
                readOnly
                disabled
                className="text-base bg-muted/50"
              />
              <p className="text-xs text-muted-foreground">
                {"\n"}
              </p>
            </div>

            {/* Name Section - Debajo del logo */}
            <div className="space-y-2">
              <Label htmlFor="name" className="text-base font-medium">{t('dom.domain_name')}</Label>
              <Input
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('dom.descriptive_name')}
                disabled={saving}
                className="text-base"
              />
              <p className="text-xs text-muted-foreground">
                {"\n"}
              </p>
            </div>

            {/* Contact Section */}
            <div className="space-y-2">
              <Label htmlFor="client" className="text-base font-medium flex items-center gap-2">
                <Building2 className="h-4 w-4 text-muted-foreground" />
                {t('dom.client')}
              </Label>
              <Input
                id="client"
                value={client}
                onChange={(e) => setClient(e.target.value)}
                placeholder={t('dom.client_name_optional')}
                disabled={saving}
                className="text-base"
              />
              <p className="text-xs text-muted-foreground">
                {"\n"}
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="contact-email" className="text-base font-medium flex items-center gap-2">
                <Mail className="h-4 w-4 text-muted-foreground" />
                {t('dom.client_contact')}
              </Label>
              <Input
                id="contact-email"
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="contact@client.example"
                disabled={saving}
                className="text-base"
              />
              <p className="text-xs text-muted-foreground">
                {"\n"}
              </p>
            </div>


            <div className="space-y-2">
              <Label htmlFor="domain-description">{t('dom.description_optional')}</Label>
              <Textarea
                id="domain-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('dom.add_description')}
                rows={3}
              />
            </div>

            <div className="space-y-2 rounded-lg border border-border p-4">
              <Label htmlFor="site-heartbeat-timeout">{language==='es'?'Avisos por falta de señal del plugin':'Missing plugin signal notifications'}</Label>
              <p className="text-xs text-muted-foreground">{language==='es'?'Se usa el plazo de la organización y se comprueba el plugin y la web antes de avisar. Solo cambia este valor si este sitio necesita más margen.':'Uses the organization timeout and checks the plugin and website before notifying. Override only when this site needs a different interval.'}</p>
              <Input id="site-heartbeat-timeout" type="number" min={8} max={168} value={heartbeatTimeout} onChange={e=>setHeartbeatTimeout(e.target.value)} placeholder={language==='es'?'Automático (organización)':'Automatic (organization)'} disabled={saving}/>
              <p className="text-xs text-muted-foreground">{language==='es'?'Horas. Déjalo vacío para heredar el plazo de la organización.':'Hours. Leave empty to inherit the organization timeout.'}</p>
              {site.connection_check?.checked_at&&<p className="text-xs text-muted-foreground">{language==='es'?'Última comprobación externa: ':'Last external check: '}{new Date(site.connection_check.checked_at).toLocaleString(language)}{site.connection_check.consecutive_failures===0?(language==='es'?' · Plugin accesible':' · Plugin reachable'):''}</p>}
            </div>

            {/* Delegated wp-admin access kill switch */}
            <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-4">
              <div className="space-y-1">
                <Label htmlFor="delegated-login-toggle" className="text-base font-medium">
                  {t('domain.delegated_login.setting_label')}
                </Label>
                <p className="text-xs text-muted-foreground max-w-prose">
                  {t('domain.delegated_login.setting_desc')}
                </p>
              </div>
              <Switch
                id="delegated-login-toggle"
                checked={delegatedEnabled}
                onCheckedChange={handleToggleDelegated}
                disabled={delegatedSaving}
              />
            </div>

            {/* Save Button */}
            <div className="flex justify-end">
              <Button
                onClick={handleSave}
                disabled={saving || uploading}
                className="bg-primary hover:bg-primary/90 text-white"
              >
                <Save className="h-4 w-4 mr-2" />
                {saving ? t('dom.saving') : t('dom.save_changes')}
              </Button>
            </div>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="silences" className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bell className="h-5 w-5" />
              {t('dom.silencing_rules')}
            </CardTitle>
            <CardDescription>
              {"\n"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AlertSilenceRules siteId={site.id} />
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  );
}
