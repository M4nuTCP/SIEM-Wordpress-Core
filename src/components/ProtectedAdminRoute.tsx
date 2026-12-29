import { useEffect, useState } from 'react';
import { validateAdminSession } from '@/utils/adminSessionValidator';
import AdminLogin from '@/pages/AdminLogin';
import AdminPanel from '@/pages/AdminPanel';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { useLanguage } from '@/contexts/LanguageContext';

export default function ProtectedAdminRoute() {
  const { t } = useLanguage();
  const [isValidSession, setIsValidSession] = useState<boolean | null>(null);

  useEffect(() => {
    // Validar sesión cada vez que el componente se monta
    const checkSession = () => {
      setIsValidSession(validateAdminSession());
    };

    checkSession();

    // Re-validar cada 30 segundos mientras el usuario está en la página
    const interval = setInterval(checkSession, 30000);

    return () => clearInterval(interval);
  }, []);

  // Mostrar loading mientras valida
  if (isValidSession === null) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <LoadingSpinner brand message={t('common.loading')} />
      </div>
    );
  }

  // Si la sesión NO es válida, mostrar login
  if (!isValidSession) {
    return <AdminLogin />;
  }

  // Si la sesión ES válida, mostrar panel
  return <AdminPanel />;
}
