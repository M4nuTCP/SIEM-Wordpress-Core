-- Purga la configuración SMTP heredada de organization_settings: las cuentas de
-- correo viven solo en smtp_accounts, donde la interfaz las muestra y edita.
DELETE FROM public.organization_settings WHERE setting_key = 'smtp_config';
