import i18n from '@/i18n';

export interface HardeningConflictEntry {
  slug: string;
  name: string;
  reason: { en: string; es: string };
}

export const HARDENING_CONFLICTS: Record<string, HardeningConflictEntry[]> = {
  disable_xmlrpc: [
    { slug: 'jetpack', name: 'Jetpack', reason: { en: 'Jetpack uses XML-RPC for server-to-server communication and legacy sync.', es: 'Jetpack usa XML-RPC para comunicarse con sus servidores y para la sincronización antigua.' } },
    { slug: 'mainwp-child', name: 'MainWP Child', reason: { en: 'MainWP uses XML-RPC for remote site management.', es: 'MainWP usa XML-RPC para gestionar el sitio a distancia.' } },
    { slug: 'jetrails-developer-helper', name: 'JetRails', reason: { en: 'Uses XML-RPC for remote management.', es: 'Usa XML-RPC para la gestión remota.' } },
    { slug: 'jetrails-developer-tools', name: 'JetRails Tools', reason: { en: 'Uses XML-RPC for remote management.', es: 'Usa XML-RPC para la gestión remota.' } },
    { slug: 'worker', name: 'ManageWP Worker', reason: { en: 'ManageWP requires XML-RPC to manage the site remotely.', es: 'ManageWP necesita XML-RPC para gestionar el sitio a distancia.' } },
    { slug: 'infinitewp-client', name: 'InfiniteWP Client', reason: { en: 'InfiniteWP uses XML-RPC for remote management.', es: 'InfiniteWP usa XML-RPC para la gestión remota.' } },
    { slug: 'blogvault-real-time-backup', name: 'BlogVault', reason: { en: 'BlogVault uses XML-RPC for backup operations.', es: 'BlogVault usa XML-RPC para las copias de seguridad.' } },
  ],
  limit_login_attempts: [
    { slug: 'wordfence', name: 'Wordfence Security', reason: { en: 'Wordfence already limits login attempts. Both active simultaneously causes cascading lockouts.', es: 'Wordfence ya limita los intentos de acceso. Con los dos activos se producen bloqueos en cadena.' } },
    { slug: 'better-wp-security', name: 'iThemes Security', reason: { en: 'iThemes Security already limits login attempts. Dual lockout causes excessive blocking.', es: 'iThemes Security ya limita los intentos de acceso. El doble bloqueo bloquea de más.' } },
    { slug: 'sucuri-scanner', name: 'Sucuri Security', reason: { en: 'Sucuri already handles login protection. Dual limiting causes cascading lockouts.', es: 'Sucuri ya protege el acceso. El doble límite provoca bloqueos en cadena.' } },
    { slug: 'limit-login-attempts-reloaded', name: 'Limit Login Attempts Reloaded', reason: { en: 'This plugin does exactly the same thing. Having both active doubles lockout duration.', es: 'Este plugin hace exactamente lo mismo. Con los dos activos, el bloqueo dura el doble.' } },
    { slug: 'loginizer', name: 'Loginizer', reason: { en: 'Loginizer already limits login attempts. Dual limiting causes cascading lockouts.', es: 'Loginizer ya limita los intentos de acceso. El doble límite provoca bloqueos en cadena.' } },
    { slug: 'jetpack', name: 'Jetpack (Protect module)', reason: { en: 'Jetpack Protect includes brute force protection. May cause double counting of failed attempts.', es: 'Jetpack Protect incluye protección contra fuerza bruta. Los intentos fallidos se pueden contar dos veces.' } },
    { slug: 'all-in-one-wp-security-and-firewall', name: 'All In One WP Security', reason: { en: 'AIOS already limits login attempts. Having both causes double lockouts.', es: 'AIOS ya limita los intentos de acceso. Con los dos activos se producen bloqueos dobles.' } },
  ],
  restrict_rest_api: [
    { slug: 'woocommerce', name: 'WooCommerce', reason: { en: 'WooCommerce checkout blocks use the REST API for unauthenticated cart and checkout. Whitelisted routes exist, but verify checkout still works after enabling.', es: 'Los bloques de pago de WooCommerce usan la API REST sin iniciar sesión para el carrito y el pago. Hay rutas permitidas, pero comprueba que el pago funciona después de activarlo.' } },
    { slug: 'jetpack', name: 'Jetpack', reason: { en: 'Jetpack sync uses REST API. Whitelisted routes exist, but verify connection after enabling.', es: 'La sincronización de Jetpack usa la API REST. Hay rutas permitidas, pero comprueba la conexión después de activarlo.' } },
    { slug: 'elementor', name: 'Elementor', reason: { en: 'Elementor uses REST API for template rendering. Whitelisted routes exist, but verify editor after enabling.', es: 'Elementor usa la API REST para mostrar las plantillas. Hay rutas permitidas, pero comprueba el editor después de activarlo.' } },
    { slug: 'google-site-kit', name: 'Site Kit by Google', reason: { en: 'Site Kit uses REST API for analytics data. Verify dashboard widget loads after enabling.', es: 'Site Kit usa la API REST para los datos de analítica. Comprueba que el widget del escritorio carga después de activarlo.' } },
  ],
  rename_login_enabled: [
    { slug: 'woocommerce', name: 'WooCommerce', reason: { en: 'WooCommerce My Account page has its own login flow. Custom login URL may cause redirect issues on hosts with aggressive cache.', es: 'La página Mi cuenta de WooCommerce tiene su propio acceso. Una URL de acceso propia puede dar problemas de redirección en alojamientos con mucha caché.' } },
    { slug: 'wps-hide-login', name: 'WPS Hide Login', reason: { en: 'This plugin does exactly the same thing. Having both active will conflict.', es: 'Este plugin hace exactamente lo mismo. Con los dos activos habrá conflicto.' } },
    { slug: 'jetpack', name: 'Jetpack', reason: { en: 'Jetpack SSO may not redirect correctly to the custom login URL.', es: 'El inicio de sesión único de Jetpack puede no redirigir bien a la URL de acceso propia.' } },
    { slug: 'theme-my-login', name: 'Theme My Login', reason: { en: 'Theme My Login replaces wp-login.php with its own templates. Conflicts with custom slug.', es: 'Theme My Login sustituye wp-login.php por sus propias plantillas. Entra en conflicto con la URL propia.' } },
    { slug: 'buddypress', name: 'BuddyPress', reason: { en: 'BuddyPress has its own login pages that may not redirect correctly.', es: 'BuddyPress tiene sus propias páginas de acceso, que pueden no redirigir bien.' } },
    { slug: 'memberpress', name: 'MemberPress', reason: { en: 'MemberPress login pages may conflict with the custom login URL.', es: 'Las páginas de acceso de MemberPress pueden entrar en conflicto con la URL de acceso propia.' } },
    { slug: 'ultimate-member', name: 'Ultimate Member', reason: { en: 'Ultimate Member has custom login/register pages that may conflict.', es: 'Ultimate Member tiene páginas propias de acceso y registro que pueden entrar en conflicto.' } },
  ],
};

const toggleLabel = (key: string) => i18n.t(key, { ns: 'settings' });

// Human-readable labels for hardening toggles, in the current language
export const HARDENING_TOGGLE_LABELS: Record<string, string> = {
  get disable_xmlrpc() { return toggleLabel('ghs.disable_xmlrpc'); },
  get limit_login_attempts() { return toggleLabel('ghs.limit_login'); },
  get restrict_rest_api() { return toggleLabel('ghs.restrict_rest'); },
  get rename_login_enabled() { return toggleLabel('ghs.hide_login'); },
};
