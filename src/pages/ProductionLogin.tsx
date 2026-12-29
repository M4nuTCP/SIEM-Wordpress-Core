import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Eye, EyeSlash as EyeOff, WarningCircle as AlertCircle } from "@phosphor-icons/react";
import { Checkbox } from '@/components/ui/checkbox';
import { ThemeToggle } from '@/components/ThemeToggle';
import { useDisposableEmailCheck, DISPOSABLE_EMAIL_ERROR } from '@/hooks/useDisposableEmailCheck';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useLanguage } from '@/contexts/LanguageContext';
import { ENV_CONFIG } from '@/config/environment';

const REPOSITORY_URL = 'https://github.com/M4nuTCP/SIEM-Wordpress-Core';

const ProductionLogin = () => {
  const { t } = useLanguage();
  const [loginCredentials, setLoginCredentials] = useState({ email: '', password: '' });
  const [registerCredentials, setRegisterCredentials] = useState({
    email: '', password: '', confirmPassword: '', fullName: '', company: '', position: '', phone: ''
  });
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [showRegisterPassword, setShowRegisterPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const navigate = useNavigate();
  // /login inicia sesión y /register crea la cuenta: la misma pantalla, y la
  // URL dice qué modo se ve (los enlaces de «Crear cuenta» llevan a /register).
  const { pathname } = useLocation();
  const mode: 'login' | 'register' = pathname === '/register' ? 'register' : 'login';
  const setMode = (next: 'login' | 'register') => navigate(next === 'register' ? '/register' : '/login');
  const { signIn, signUp, signInWithGoogle, user } = useAuth();
  const { toast } = useToast();
  const { isDisposable, isChecking: isCheckingEmail, checkEmail } = useDisposableEmailCheck();

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      if (registerCredentials.email) checkEmail(registerCredentials.email);
    }, 500);
    return () => clearTimeout(timeoutId);
  }, [registerCredentials.email, checkEmail]);

  useEffect(() => { if (user) navigate('/app'); }, [user, navigate]);

  const handleUserLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      const { error } = await signIn(loginCredentials.email, loginCredentials.password);
      if (error) {
        toast({ title: t('prod.auth_error'), description: t('prod.wrong_credentials'), variant: 'destructive' });
      } else {
        if (!rememberMe) { sessionStorage.setItem('siemwp_temp_session', 'true'); localStorage.setItem('siemwp_was_temp', 'true'); } else { localStorage.removeItem('siemwp_was_temp'); }
        toast({ title: t('prod.access_granted'), description: t('prod.welcome_system') });
        navigate('/app');
      }
    } catch (error) {
      toast({ title: t('common.error'), description: t('prod.login_error'), variant: 'destructive' });
    } finally { setIsLoading(false); }
  };

  const getPasswordStrength = (password: string) => {
    let strength = 0;
    const checks = { length: password.length >= 8, lowercase: /[a-z]/.test(password), uppercase: /[A-Z]/.test(password), number: /\d/.test(password), special: /[!@#$%^&*(),.?":{}|<>]/.test(password) };
    if (checks.length) strength++; if (checks.lowercase) strength++; if (checks.uppercase) strength++; if (checks.number) strength++; if (checks.special) strength++;
    return { score: strength, checks, allMet: checks.length && checks.lowercase && checks.uppercase && checks.number && checks.special };
  };

  const getPasswordRequirements = (password: string) => {
    const { checks } = getPasswordStrength(password);
    return [
      { met: checks.length, text: t('prod.password_req_length') },
      { met: checks.lowercase, text: t('prod.password_req_lower') },
      { met: checks.uppercase, text: t('prod.password_req_upper') },
      { met: checks.number, text: t('prod.password_req_number') },
      { met: checks.special, text: t('prod.password_req_special') },
    ];
  };

  const handleUserRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isDisposable) { toast({ title: t('prod.disposable_email'), description: t('prod.disposable_email_desc'), variant: "destructive" }); return; }
    if (registerCredentials.password !== registerCredentials.confirmPassword) { toast({ title: t('common.error'), description: t('prod.passwords_mismatch'), variant: "destructive" }); return; }
    const passwordValidation = getPasswordStrength(registerCredentials.password);
    if (!passwordValidation.allMet) { toast({ title: t('prod.invalid_password'), description: t('prod.password_requirements'), variant: "destructive" }); return; }
    if (registerCredentials.phone && !/^\+?[\d\s-()]+$/.test(registerCredentials.phone)) { toast({ title: t('common.error'), description: t('prod.invalid_phone'), variant: "destructive" }); return; }
    setIsLoading(true);
    try {
      const { data: signUpData, error: signUpError } = await signUp(registerCredentials.email, registerCredentials.password, {
        full_name: registerCredentials.fullName, company: registerCredentials.company, position: registerCredentials.position, phone: registerCredentials.phone
      });
      if (signUpError) {
        if (signUpError.message.includes(DISPOSABLE_EMAIL_ERROR)) { toast({ title: t('prod.disposable_email'), description: t('prod.disposable_email_desc'), variant: "destructive" }); return; }
        if (signUpError.message.includes('already registered') || signUpError.message.includes('User already registered')) { toast({ title: t('prod.register_error'), description: t('prod.existing_email'), variant: "destructive" }); return; }
        if (signUpError.message.includes('rate limit')) { toast({ title: t('prod.too_many_attempts'), description: t('prod.wait_before_retry'), variant: "destructive" }); return; }
        toast({ title: t('prod.register_error'), description: signUpError.message, variant: "destructive" }); return;
      }
      if (signUpData?.user?.identities?.length === 0) { toast({ title: t('prod.register_error'), description: t('prod.existing_email'), variant: "destructive" }); return; }
      navigate('/auth/check-email', { state: { email: registerCredentials.email }, replace: true });
    } catch (error) {
      toast({ title: t('common.error'), description: t('prod.register_generic_error'), variant: "destructive" });
    } finally { setIsLoading(false); }
  };

  const handleGoogleSignIn = async () => {
    setIsLoading(true);
    try {
      const { error } = await signInWithGoogle();
      if (error) toast({ title: t('common.error'), description: error.message, variant: "destructive" });
    } catch (error) {
      toast({ title: t('common.error'), description: t('prod.google_error'), variant: "destructive" });
    } finally { setIsLoading(false); }
  };

  const GoogleIcon = () => (
    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden>
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  );

  const isRegister = mode === 'register';
  const passwordStrength = getPasswordStrength(registerCredentials.password);
  const strengthTone = passwordStrength.score < 2
    ? { bar: 'bg-destructive', text: 'text-destructive', label: t('prod.weak') }
    : passwordStrength.score < 4
      ? { bar: 'bg-warning', text: 'text-warning', label: t('prod.medium') }
      : { bar: 'bg-success', text: 'text-success', label: t('prod.strong') };
  const spinner = <span className="h-4 w-4 rounded-full border-2 border-primary-foreground border-t-transparent animate-spin" />;

  const passwordToggle = (shown: boolean, onToggle: () => void) => (
    <button
      type="button"
      onClick={onToggle}
      disabled={isLoading}
      aria-label={shown ? t('prod.hide_password') : t('prod.show_password')}
      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
    >
      {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
    </button>
  );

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
        <div className={`w-full ${isRegister ? 'max-w-[520px]' : 'max-w-[380px]'}`}>
          {!ENV_CONFIG.BACKEND_CONFIGURED && (
            <Alert className="mb-8">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>{t('prod.no_backend_title')}</AlertTitle>
              <AlertDescription>
                {t('prod.no_backend_desc')}{' '}
                <Link to="/demo" className="text-primary underline-offset-4 hover:underline">{t('prod.no_backend_demo')}</Link>
              </AlertDescription>
            </Alert>
          )}

          {isRegister ? (
            <>
              <h1 className="text-foreground">{t('prod.create_account')}</h1>
              <p className="mt-2 text-sm text-muted-foreground">{t('prod.register_subtitle')}</p>
            </>
          ) : (
            <h1 className="sr-only">{t('prod.sign_in')}</h1>
          )}

          {!isRegister ? (
            <>
              <form onSubmit={handleUserLogin} className="space-y-5">
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" type="email" autoComplete="email" placeholder="you@company.example" value={loginCredentials.email} onChange={(e) => setLoginCredentials({ ...loginCredentials, email: e.target.value })} disabled={isLoading} required />
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-4">
                    <Label htmlFor="password">{t('auth.password')}</Label>
                    <Link to="/forgot-password" className="text-sm text-primary underline-offset-4 hover:underline">{t('prod.forgot_password')}</Link>
                  </div>
                  <div className="relative">
                    <Input id="password" type={showLoginPassword ? "text" : "password"} autoComplete="current-password" className="pr-10" value={loginCredentials.password} onChange={(e) => setLoginCredentials({ ...loginCredentials, password: e.target.value })} disabled={isLoading} required />
                    {passwordToggle(showLoginPassword, () => setShowLoginPassword(!showLoginPassword))}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Checkbox id="rememberMe" checked={rememberMe} onCheckedChange={(checked) => setRememberMe(checked === true)} disabled={isLoading} />
                  <Label htmlFor="rememberMe" className="cursor-pointer text-sm text-muted-foreground">{t('prod.remember_me')}</Label>
                </div>

                <Button type="submit" className="w-full" disabled={isLoading}>
                  {isLoading ? <>{spinner}{t('prod.signing_in')}</> : t('prod.sign_in')}
                </Button>
              </form>

              {ENV_CONFIG.GOOGLE_LOGIN && (
                <>
                  <div className="my-6 flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="h-px flex-1 bg-border" />
                    {t('prod.or_continue')}
                    <span className="h-px flex-1 bg-border" />
                  </div>

                  <Button type="button" variant="outline" className="w-full" onClick={handleGoogleSignIn} disabled={isLoading}>
                    <GoogleIcon />
                    {t('prod.continue_google')}
                  </Button>
                </>
              )}

              <p className="mt-8 text-sm text-muted-foreground">
                {t('prod.no_account')}{' '}
                <button type="button" onClick={() => setMode('register')} className="text-primary underline-offset-4 hover:underline">{t('prod.create_account')}</button>
              </p>
            </>
          ) : (
            <>
              <form onSubmit={handleUserRegister} className="mt-8 space-y-5">
                <div className="grid grid-cols-1 items-start gap-x-4 gap-y-5 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="register-name">{t('prod.full_name')}</Label>
                    <Input id="register-name" type="text" autoComplete="name" placeholder="John Doe" value={registerCredentials.fullName} onChange={(e) => setRegisterCredentials({ ...registerCredentials, fullName: e.target.value })} disabled={isLoading} required />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="register-email">Email *</Label>
                    <Input id="register-email" type="email" autoComplete="email" placeholder="you@company.example" className={isDisposable ? 'border-destructive' : ''} value={registerCredentials.email} onChange={(e) => setRegisterCredentials({ ...registerCredentials, email: e.target.value })} disabled={isLoading} required />
                    {isCheckingEmail && (
                      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="h-3 w-3 rounded-full border-2 border-primary border-t-transparent animate-spin" />{t('prod.verifying_email')}
                      </p>
                    )}
                    {isDisposable && (
                      <Alert variant="destructive" className="py-1.5">
                        <AlertCircle className="h-4 w-4" />
                        <AlertDescription className="text-xs">{t('prod.no_disposable')}</AlertDescription>
                      </Alert>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="register-company">{t('prod.company')}</Label>
                    <Input id="register-company" type="text" autoComplete="organization" placeholder="Acme Corp" value={registerCredentials.company} onChange={(e) => setRegisterCredentials({ ...registerCredentials, company: e.target.value })} disabled={isLoading} />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="register-position">{t('prod.position')}</Label>
                    <Input id="register-position" type="text" autoComplete="organization-title" placeholder="Developer" value={registerCredentials.position} onChange={(e) => setRegisterCredentials({ ...registerCredentials, position: e.target.value })} disabled={isLoading} />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="register-phone">{t('prod.phone')} <span className="text-xs text-muted-foreground">{t('prod.optional')}</span></Label>
                    <Input id="register-phone" type="tel" autoComplete="tel" placeholder="+1 202 555 0123" value={registerCredentials.phone} onChange={(e) => setRegisterCredentials({ ...registerCredentials, phone: e.target.value })} disabled={isLoading} />
                  </div>
                </div>

                <div className="grid grid-cols-1 items-start gap-x-4 gap-y-5 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="register-password">{t('prod.password')}</Label>
                    <div className="relative">
                      <Input id="register-password" type={showRegisterPassword ? "text" : "password"} autoComplete="new-password" placeholder={t('prod.secure_password')} className="pr-10" value={registerCredentials.password} onChange={(e) => setRegisterCredentials({ ...registerCredentials, password: e.target.value })} disabled={isLoading} required />
                      {passwordToggle(showRegisterPassword, () => setShowRegisterPassword(!showRegisterPassword))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="confirm-password">{t('prod.confirm_password')}</Label>
                    <div className="relative">
                      <Input id="confirm-password" type={showConfirmPassword ? "text" : "password"} autoComplete="new-password" placeholder={t('prod.repeat_password')} className="pr-10" value={registerCredentials.confirmPassword} onChange={(e) => setRegisterCredentials({ ...registerCredentials, confirmPassword: e.target.value })} disabled={isLoading} required />
                      {passwordToggle(showConfirmPassword, () => setShowConfirmPassword(!showConfirmPassword))}
                    </div>
                  </div>
                </div>

                {registerCredentials.password && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-3">
                      <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                        <div className={`h-full transition-all ${strengthTone.bar}`} style={{ width: `${passwordStrength.score / 5 * 100}%` }} />
                      </div>
                      <span className={`text-xs ${strengthTone.text}`}>{strengthTone.label}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-3">
                      {getPasswordRequirements(registerCredentials.password).map((req, index) => (
                        <div key={index} className={`flex items-center gap-1.5 text-xs ${req.met ? "text-success" : "text-muted-foreground"}`}>
                          <span>{req.met ? "✓" : "○"}</span>
                          <span>{req.text}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <Button type="submit" className="w-full" disabled={isLoading || isDisposable || isCheckingEmail}>
                  {isLoading ? <>{spinner}{t('prod.creating_account')}</> : t('prod.create_account')}
                </Button>
              </form>

              <p className="mt-8 text-sm text-muted-foreground">
                {t('register.have_account')}{' '}
                <button type="button" onClick={() => setMode('login')} className="text-primary underline-offset-4 hover:underline">{t('prod.sign_in')}</button>
              </p>
            </>
          )}
        </div>
      </main>

      <footer className="px-6 py-6 text-xs text-muted-foreground sm:px-10">
        <a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-foreground">SIEM WordPress · AGPL-3.0</a>
      </footer>
    </div>
  );
};

export default ProductionLogin;
