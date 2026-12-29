import { useState, useCallback, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';

// Message returned by the Auth "before-user-created" hook
// (public.hook_block_disposable_email_signup) when it rejects a signup.
export const DISPOSABLE_EMAIL_ERROR = 'disposable_email_not_allowed';

interface DisposableCheckResult {
  isDisposable: boolean;
  isChecking: boolean;
  error: string | null;
}

// Early warning for the register form. The decision is enforced server-side by
// the Auth hook against the same table (public.blocked_email_domains), so if
// this check fails the form lets the user through and the signup is still
// rejected by the backend.
export const useDisposableEmailCheck = () => {
  const [result, setResult] = useState<DisposableCheckResult>({
    isDisposable: false,
    isChecking: false,
    error: null
  });
  // Debounced checks can resolve out of order; only the latest email counts.
  const latestEmail = useRef('');

  const checkEmail = useCallback(async (email: string) => {
    latestEmail.current = email;
    if (!email || !email.includes('@')) {
      setResult({ isDisposable: false, isChecking: false, error: null });
      return;
    }

    setResult({ isDisposable: false, isChecking: true, error: null });

    const { data, error } = await supabase.rpc('email_domain_is_blocked', { p_email: email });
    if (latestEmail.current !== email) return;

    if (error) {
      console.error('Error checking disposable email:', error);
      setResult({ isDisposable: false, isChecking: false, error: null });
      return;
    }

    setResult({ isDisposable: data === true, isChecking: false, error: null });
  }, []);

  const reset = useCallback(() => {
    latestEmail.current = '';
    setResult({ isDisposable: false, isChecking: false, error: null });
  }, []);

  return {
    ...result,
    checkEmail,
    reset
  };
};
