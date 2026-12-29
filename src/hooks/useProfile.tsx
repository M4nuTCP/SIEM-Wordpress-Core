import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import i18n from "@/i18n";

interface PasswordChangeData {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export const useProfile = () => {
  const { user, profile, updateProfile, userRole } = useAuth();
  const [loading, setLoading] = useState(false);

  const changePassword = async (data: PasswordChangeData) => {
    if (!user?.email) {
      return { error: { message: i18n.t('auth_err.not_signed_in', { ns: 'auth' }) } };
    }

    setLoading(true);
    
    try {
      // Primero verificar la contraseña actual creando una nueva sesión temporal
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: data.currentPassword
      });

      if (signInError) {
        return { error: { message: i18n.t('pwd.err_current_wrong', { ns: 'settings' }) } };
      }

      // Ahora actualizar la contraseña
      const { error: updateError } = await supabase.auth.updateUser({
        password: data.newPassword
      });

      if (updateError) {
        return { error: { message: updateError.message || i18n.t('pwd.err_change', { ns: 'settings' }) } };
      }

      // Close the other sessions of this user and remember if it worked.
      let otherSessionsClosed = false;
      try {
        const { error: signOutError } = await supabase.auth.signOut({ scope: 'others' });
        if (signOutError) throw signOutError;
        otherSessionsClosed = true;
      } catch (sessionError) {
        console.warn('Could not close the other sessions:', sessionError);
      }

      // Log security event
      try {
        await supabase.from('security_audit_log').insert({
          user_id: user.id,
          action_type: 'password_change',
          resource_type: 'user_account',
          metadata: {
            changed_at: new Date().toISOString(),
            sessions_invalidated: otherSessionsClosed
          }
        });
      } catch (logError) {
        console.warn('Could not log the security event:', logError);
      }

      return { error: null };
    } catch (error: any) {
      return { error: { message: `${i18n.t('pwd.err_change', { ns: 'settings' })}: ${error.message}` } };
    } finally {
      setLoading(false);
    }
  };

  const changeRole = async (targetUserId: string, newRole: 'admin' | 'user' | 'siem_manager') => {
    if (!user || userRole !== 'admin') {
      return { error: { message: i18n.t('um.role_err_no_permission', { ns: 'settings' }) } };
    }

    // Prevent self-role changes to avoid privilege escalation
    if (targetUserId === user.id) {
      return { error: { message: i18n.t('um.role_err_self', { ns: 'settings' }) } };
    }

    setLoading(true);
    try {
      // Get current role of target user for audit log
      const { data: currentRoleData } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', targetUserId)
        .single();

      // Cambio atómico y autorizado en el servidor: la RPC valida admin + misma org con
      // auth.uid() (no confía en el cliente) y aplica el rol limpiando los previos.
      const { data: result, error } = await (supabase as any).rpc('set_member_role', {
        p_target_user_id: targetUserId,
        p_role: newRole,
      });

      if (error) {
        return { error };
      }
      if (!(result as { ok?: boolean })?.ok) {
        const code = (result as { code?: string })?.code;
        const messages: Record<string, string> = {
          self: i18n.t('um.role_err_self', { ns: 'settings' }),
          forbidden: i18n.t('um.role_err_forbidden', { ns: 'settings' }),
          invalid_role: i18n.t('um.role_err_invalid', { ns: 'settings' }),
          unauthenticated: i18n.t('um.role_err_session', { ns: 'settings' }),
        };
        return { error: { message: (code && messages[code]) || i18n.t('um.role_err_generic', { ns: 'settings' }) } };
      }

      // Log security event
      await supabase.from('security_audit_log').insert({
        user_id: user.id,
        action_type: 'role_change',
        resource_type: 'user_role',
        metadata: {
          target_user_id: targetUserId,
          old_role: currentRoleData?.role || 'unknown',
          new_role: newRole,
          changed_at: new Date().toISOString(),
          changed_by: user.id
        }
      });

      return { error: null };
    } catch (error: any) {
      return { error: { message: i18n.t('um.role_err_generic', { ns: 'settings' }) } };
    } finally {
      setLoading(false);
    }
  };

  return {
    loading,
    changePassword,
    changeRole,
  };
};
