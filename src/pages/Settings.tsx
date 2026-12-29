import { useState, useEffect } from "react";
import { User, Users, Envelope as Mail, ListChecks } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import { ProfileSection } from "@/components/settings/ProfileSection";
import { UserManagementSection } from "@/components/settings/UserManagementSection";
import { EmailConfigSection } from "@/components/settings/EmailConfigSection";
import { AlertConfigurationEnhanced } from "@/components/siemwp/AlertConfigurationEnhanced";
import { useLanguage } from "@/contexts/LanguageContext";
import { useAuth } from "@/hooks/useAuth";
import { useParams, useSearchParams } from "react-router-dom";

type SettingsSectionType = 'profile' | 'users' | 'email' | 'catalog';
const SETTINGS_SECTIONS: SettingsSectionType[] = ['profile', 'users', 'email', 'catalog'];
// Seguridad y Preferencias son bloques de Perfil: sus URLs abren Perfil y bajan
// hasta el bloque correspondiente.
const MERGED_INTO_PROFILE = ['security', 'preferences'];

const isSettingsSection = (value: string | undefined | null): value is SettingsSectionType =>
  !!value && SETTINGS_SECTIONS.includes(value as SettingsSectionType);

export default function Settings() {
  const [activeSection, setActiveSection] = useState<SettingsSectionType>('profile');
  
  const navigate = useNavigate();
  const { t } = useLanguage();
  const { isAdmin } = useAuth();
  const [searchParams] = useSearchParams();
  const { section: routeSection } = useParams<{ section?: string }>();

  useEffect(() => {
    const section = searchParams.get('section');
    const conv = searchParams.get('conv');

    if (isSettingsSection(section)) {
      setActiveSection(section as SettingsSectionType);
      const next = new URLSearchParams(searchParams);
      next.delete('section');
      if (!conv) next.delete('conv');
      navigate(`/app/settings/${section}${next.toString() ? `?${next.toString()}` : ''}`, { replace: true });
    } else if (isSettingsSection(routeSection)) {
      setActiveSection(routeSection);
    } else if (routeSection && MERGED_INTO_PROFILE.includes(routeSection)) {
      setActiveSection('profile');
      navigate('/app/settings/profile', { replace: true });
      requestAnimationFrame(() => {
        document.getElementById(routeSection)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, [searchParams, routeSection, navigate]);

  const settingsSections = [
    { id: 'profile' as SettingsSectionType, label: t('settings.tab.profile'), icon: User },
    ...(isAdmin ? [
      { id: 'users' as SettingsSectionType, label: t('settings.tab.users'), icon: Users },
    ] : []),
    ...(isAdmin ? [
      { id: 'email' as SettingsSectionType, label: t('settings.tab.email'), icon: Mail },
    ] : []),
    { id: 'catalog' as SettingsSectionType, label: t('nav.catalog'), icon: ListChecks },
  ];

  const renderActiveSection = () => {
    switch (activeSection) {
      case 'profile': return <ProfileSection />;
      case 'catalog': return <AlertConfigurationEnhanced />;
      case 'email': return <EmailConfigSection />;
      case 'users': return <UserManagementSection />;
      default: return <ProfileSection />;
    }
  };

  return (
    <div className="space-y-8">
      {/* Horizontal tab navigation — repartida a lo ancho, sin scroll */}
      <div className="flex items-center border-b border-border">
        {settingsSections.map((section) => {
          const Icon = section.icon;
          const isActive = activeSection === section.id;
          return (
            <button
              key={section.id}
              className={`flex flex-1 min-w-0 items-center justify-center gap-2 whitespace-nowrap px-2 py-2.5 text-sm border-b-2 transition-colors -mb-px ${
                isActive
                  ? "border-primary text-foreground font-medium"
                  : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
              }`}
              onClick={() => navigate(`/app/settings/${section.id}`)}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{section.label}</span>
            </button>
          );
        })}
      </div>

      {/* Full-width content */}
      <div className="w-full">
        {renderActiveSection()}
      </div>
    </div>
  );
}
