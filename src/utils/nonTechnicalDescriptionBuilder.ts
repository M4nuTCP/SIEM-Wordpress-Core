/**
 * Builds dynamic, contextual non-technical descriptions for security alerts
 * by reading the alert's details, source, and metadata.
 */

import { ALERT_CATALOG } from '@/data/alertCatalog';
import i18n from '@/i18n';
import { buildSuspiciousQueryDescription, isSuspiciousQueryType } from '../../supabase/functions/_shared/suspicious-query-presentation';

interface AlertData {
  event_type?: string;
  alert_type?: string;
  status?: string;
  details?: Record<string, any>;
  source?: {
    ip?: string;
    username?: string;
    path?: string;
    method?: string;
    ua?: string;
    country?: string;
    user_id?: number | string;
  };
  summary?: string;
  description?: string;
  domain?: string;
  severity?: string;
  metrics?: { count?: number; window_seconds?: number };
}

const isEn = () => (i18n?.language || 'es').startsWith('en');
const pick = (es: string, en: string) => (isEn() ? en : es);

// Attack type explanations for suspicious_query / scanner alerts
const ATTACK_TYPE_EXPLANATIONS_ES: Record<string, string> = {
  'path traversal': 'El atacante está intentando un ataque de "Path Traversal" (travesía de rutas): consiste en manipular las URLs para acceder a archivos internos de tu servidor que deberían estar protegidos. Es como si alguien intentara colarse por los pasillos de servicio de un edificio para llegar a zonas restringidas.',
  'sql injection': 'El atacante está intentando un ataque de "Inyección SQL": introduce comandos de base de datos disfrazados en formularios o URLs de tu web para robar, modificar o borrar la información almacenada (datos de clientes, contraseñas, pedidos). Es como si alguien metiera instrucciones falsas en el buzón de tu empresa para que el empleado ejecute órdenes que no debería.',
  'xss': 'El atacante está intentando un ataque "XSS" (Cross-Site Scripting): inyecta código malicioso en tu web para que se ejecute en el navegador de tus visitantes. Cuando un usuario visita tu página, ese código roba sus cookies de sesión, credenciales o redirige a sitios falsos. Es como si alguien pegara un cartel falso en tu tienda que engaña a tus clientes.',
  'cross-site scripting': 'El atacante está intentando un ataque "XSS" (Cross-Site Scripting): inyecta código malicioso en tu web para que se ejecute en el navegador de tus visitantes, robando sus sesiones o datos personales.',
  'lfi': 'El atacante está intentando un ataque "LFI" (Local File Inclusion): intenta hacer que tu servidor lea y muestre archivos internos que contienen contraseñas, configuraciones y datos sensibles. Es como engañar a un empleado para que lea documentos confidenciales en voz alta.',
  'rfi': 'El atacante está intentando un ataque "RFI" (Remote File Inclusion): intenta hacer que tu servidor cargue y ejecute un archivo malicioso desde otro servidor controlado por el atacante, permitiéndole tomar control total de tu web.',
  'command injection': 'El atacante está intentando un ataque de "Inyección de comandos": envía instrucciones al sistema operativo de tu servidor disfrazadas como datos normales, para ejecutar acciones como instalar software malicioso o robar archivos.',
  'file upload': 'El atacante está intentando subir un archivo malicioso a tu servidor (como un script PHP disfrazado de imagen) que le permitiría ejecutar comandos y tomar control de tu web.',
  'directory listing': 'El atacante está intentando ver el listado de archivos y carpetas de tu servidor para encontrar archivos sensibles como copias de seguridad, configuraciones o datos privados.',
  'brute force': 'El atacante está probando miles de combinaciones de usuario y contraseña de forma automática para intentar entrar en tu web.',
  'scanner': 'Se ha detectado un escáner de vulnerabilidades automático analizando tu web en busca de puntos débiles que pueda explotar.',
  'backdoor': 'Se ha detectado un intento de instalar o usar una "puerta trasera" (backdoor): un acceso oculto que permite al atacante entrar a tu web sin necesidad de contraseña.',
  'xmlrpc': 'El atacante está abusando del servicio XML-RPC de WordPress, que permite comunicación remota, para lanzar ataques de fuerza bruta o amplificación.',
  'enumeration': 'El atacante está recopilando información sobre tu web: nombres de usuario, plugins instalados, versión de WordPress, etc., para preparar un ataque más preciso.',
};

const ATTACK_TYPE_EXPLANATIONS_EN: Record<string, string> = {
  'path traversal': 'The attacker is attempting a "Path Traversal" attack: they manipulate URLs to reach internal server files that should be protected. It is like sneaking through a building\'s service corridors to get into restricted areas.',
  'sql injection': 'The attacker is attempting a "SQL Injection" attack: they slip database commands disguised inside forms or URLs of your site to steal, modify or delete stored data (customer records, passwords, orders). It is like putting fake instructions in the company mailbox so an employee executes orders that should not be run.',
  'xss': 'The attacker is attempting an "XSS" (Cross-Site Scripting) attack: they inject malicious code into your site so it runs in your visitors\' browsers. When a user loads the page, that code steals their session cookies, credentials or redirects them to fake sites. It is like sticking a fake sign inside your shop that tricks your customers.',
  'cross-site scripting': 'The attacker is attempting an "XSS" (Cross-Site Scripting) attack: they inject malicious code into your site so it runs in your visitors\' browsers, stealing sessions or personal data.',
  'lfi': 'The attacker is attempting an "LFI" (Local File Inclusion) attack: they try to make your server read and expose internal files that contain passwords, configurations and sensitive data. It is like tricking an employee into reading confidential documents out loud.',
  'rfi': 'The attacker is attempting an "RFI" (Remote File Inclusion) attack: they try to make your server load and execute a malicious file from a server they control, taking full control of your site.',
  'command injection': 'The attacker is attempting a "Command Injection" attack: they send instructions to your server\'s operating system disguised as normal data, to run actions like installing malware or stealing files.',
  'file upload': 'The attacker is trying to upload a malicious file to your server (for example a PHP script disguised as an image) that would let them run commands and take over your site.',
  'directory listing': 'The attacker is trying to list your server\'s files and folders to find sensitive items such as backups, configurations or private data.',
  'brute force': 'The attacker is trying thousands of username/password combinations automatically to break into your site.',
  'scanner': 'An automated vulnerability scanner has been detected analyzing your site for weak spots it can exploit.',
  'backdoor': 'An attempt to install or use a "backdoor" has been detected: a hidden access that lets the attacker enter your site without a password.',
  'xmlrpc': 'The attacker is abusing WordPress\'s XML-RPC service — which allows remote communication — to launch brute-force or amplification attacks.',
  'enumeration': 'The attacker is gathering information about your site: usernames, installed plugins, WordPress version, etc. to prepare a more precise attack.',
};

// Target file/path explanations
const TARGET_PATH_EXPLANATIONS_ES: Record<string, string> = {
  '.htpasswd': 'El archivo ".htpasswd" contiene contraseñas cifradas de acceso a zonas protegidas de tu servidor. Si el atacante consigue leerlo, podría descifrar las contraseñas y acceder a áreas restringidas.',
  '.htaccess': 'El archivo ".htaccess" controla las reglas de seguridad y acceso de tu web. Modificarlo podría permitir redirigir a tus visitantes a sitios maliciosos o desactivar protecciones.',
  'wp-config.php': 'El archivo "wp-config.php" es el más sensible de WordPress: contiene las contraseñas de la base de datos, claves secretas y la configuración completa. Si el atacante lo obtiene, tiene acceso total a toda la información de tu web.',
  'wp-config': 'El archivo de configuración de WordPress contiene las credenciales de la base de datos y claves secretas. Es el objetivo más valioso para un atacante.',
  '/etc/passwd': 'El atacante intenta acceder al archivo de usuarios del sistema operativo del servidor para obtener nombres de cuenta que luego usará para intentar entrar.',
  '/etc/shadow': 'El atacante intenta acceder al archivo de contraseñas cifradas del sistema operativo, que contiene los hashes de las contraseñas de todos los usuarios del servidor.',
  'xmlrpc.php': 'El atacante está accediendo al archivo XML-RPC, una interfaz que permite controlar WordPress remotamente. Es frecuentemente usado para ataques de fuerza bruta masivos.',
  'wp-login.php': 'El atacante está accediendo a la página de inicio de sesión de WordPress, probablemente para intentar un ataque de fuerza bruta.',
  'readme.html': 'El atacante intenta obtener información sobre la versión de WordPress instalada a través del archivo readme, para buscar vulnerabilidades específicas de esa versión.',
  'debug.log': 'El atacante intenta acceder al archivo de errores de WordPress, que puede contener información sensible como rutas del servidor, errores de base de datos y mensajes de depuración.',
  'wp-admin': 'El atacante está intentando acceder al panel de administración de WordPress.',
  '.env': 'El archivo ".env" contiene variables de entorno con claves secretas, contraseñas de bases de datos y tokens de APIs. Es un objetivo de alto valor.',
  'backup': 'El atacante busca archivos de copia de seguridad que pueden contener toda la base de datos, contraseñas y configuraciones de tu web.',
  '.sql': 'El atacante busca archivos de base de datos SQL que pueden contener toda la información de tu web: usuarios, contraseñas, contenido y datos de clientes.',
  '.zip': 'El atacante busca archivos comprimidos que pueden contener copias de seguridad completas de tu web.',
  'phpmyadmin': 'El atacante intenta acceder a phpMyAdmin, una herramienta de gestión de base de datos. Si lo consigue, puede leer, modificar o borrar toda la información de tu web.',
  'adminer': 'El atacante busca Adminer, una herramienta de gestión de base de datos que podría dar acceso a toda la información almacenada.',
};

const TARGET_PATH_EXPLANATIONS_EN: Record<string, string> = {
  '.htpasswd': 'The ".htpasswd" file stores hashed passwords used to access protected areas of your server. If the attacker can read it, they could crack the passwords and reach restricted areas.',
  '.htaccess': 'The ".htaccess" file controls your site\'s security and access rules. Modifying it could let them redirect your visitors to malicious sites or disable protections.',
  'wp-config.php': 'The "wp-config.php" file is the most sensitive file in WordPress: it contains the database passwords, secret keys and the whole configuration. If the attacker gets it, they have full access to every piece of information on your site.',
  'wp-config': 'The WordPress configuration file contains database credentials and secret keys. It is the highest-value target for an attacker.',
  '/etc/passwd': 'The attacker is trying to read the server OS user list to obtain account names they can later use to log in.',
  '/etc/shadow': 'The attacker is trying to reach the OS password-hash file, which contains the hashes of every system user.',
  'xmlrpc.php': 'The attacker is hitting the XML-RPC file, an interface that allows remote control of WordPress. It is frequently used in large-scale brute-force attacks.',
  'wp-login.php': 'The attacker is hitting the WordPress login page, probably to attempt a brute-force attack.',
  'readme.html': 'The attacker is trying to learn the installed WordPress version through the readme file so they can look for version-specific vulnerabilities.',
  'debug.log': 'The attacker is trying to reach the WordPress error log, which can contain sensitive info such as server paths, database errors and debug messages.',
  'wp-admin': 'The attacker is trying to reach the WordPress admin panel.',
  '.env': 'The ".env" file contains environment variables with secret keys, database passwords and API tokens. It is a high-value target.',
  'backup': 'The attacker is looking for backup files that may contain the full database, passwords and configuration of your site.',
  '.sql': 'The attacker is looking for SQL database dumps that may contain every piece of information on your site: users, passwords, content and customer data.',
  '.zip': 'The attacker is looking for ZIP files that may hold complete backups of your site.',
  'phpmyadmin': 'The attacker is trying to reach phpMyAdmin, a database management tool. If they succeed, they can read, modify or delete all of your site\'s data.',
  'adminer': 'The attacker is looking for Adminer, a database management tool that could grant access to everything stored in the database.',
};

function getAttackTypeExplanation(attackType: string): string | null {
  const lower = attackType.toLowerCase().trim();
  const table = isEn() ? ATTACK_TYPE_EXPLANATIONS_EN : ATTACK_TYPE_EXPLANATIONS_ES;
  for (const [key, explanation] of Object.entries(table)) {
    if (lower.includes(key) || key.includes(lower)) {
      return explanation;
    }
  }
  return null;
}

function getTargetPathExplanation(path: string): string | null {
  const lower = path.toLowerCase().trim();
  const table = isEn() ? TARGET_PATH_EXPLANATIONS_EN : TARGET_PATH_EXPLANATIONS_ES;
  for (const [key, explanation] of Object.entries(table)) {
    if (lower.includes(key)) {
      return explanation;
    }
  }
  return null;
}

function buildContextualDetails(alert: AlertData): string[] {
  const parts: string[] = [];
  const details = alert.details || {};
  const source = alert.source || {};

  // Attack type
  const attackType = details.attack_type || details.attackType || details.attack || '';
  if (attackType) {
    const explanation = getAttackTypeExplanation(String(attackType));
    if (explanation) {
      parts.push(explanation);
    }
  }

  // Target path / request URI
  const targetPath = details.request_uri || details.requestUri || details.path || details.file_target || details.filename || source.path || '';
  if (targetPath) {
    const pathExplanation = getTargetPathExplanation(String(targetPath));
    if (pathExplanation) {
      parts.push(pick(
        `🎯 Objetivo específico: "${targetPath}". ${pathExplanation}`,
        `🎯 Specific target: "${targetPath}". ${pathExplanation}`
      ));
    } else {
      parts.push(pick(
        `🎯 El atacante apuntó específicamente a la ruta "${targetPath}" de tu web.`,
        `🎯 The attacker specifically targeted the path "${targetPath}" on your site.`
      ));
    }
  }

  // Suspicious patterns
  const patterns = details.suspicious_patterns || details.suspiciousPatterns || details.patterns;
  if (patterns && Array.isArray(patterns)) {
    const patternCount = patterns.length;
    const patternTypes = patterns.map((p: any) => p.type || p.pattern || '').filter(Boolean);
    if (patternTypes.length > 0) {
      parts.push(pick(
        `🔍 Se detectaron ${patternCount} patrón(es) sospechoso(s) de tipo: ${patternTypes.join(', ')}.`,
        `🔍 ${patternCount} suspicious pattern(s) detected of type: ${patternTypes.join(', ')}.`
      ));
    }
  }

  // IP address
  const ip = details.ip_address || details.ip || source.ip || '';
  if (ip) {
    parts.push(pick(
      `📍 La actividad proviene de la dirección IP ${ip}.`,
      `📍 The activity comes from IP address ${ip}.`
    ));
  }

  // Country
  const country = details.country || source.country || '';
  if (country) {
    parts.push(pick(
      `🌍 El origen se encuentra en ${country}.`,
      `🌍 The source is located in ${country}.`
    ));
  }

  // Username targeted
  const username = details.username || source.username || details.user || '';
  if (username) {
    parts.push(pick(
      `👤 La cuenta objetivo es "${username}".`,
      `👤 The targeted account is "${username}".`
    ));
  }

  // User agent
  const ua = details.user_agent || details.userAgent || source.ua || '';
  if (ua && typeof ua === 'string') {
    if (ua.toLowerCase().includes('bot') || ua.toLowerCase().includes('crawler') || ua.toLowerCase().includes('scanner')) {
      parts.push(pick(
        `🤖 Se ha usado un programa automatizado (bot/escáner) para realizar este ataque.`,
        `🤖 An automated program (bot/scanner) was used to carry out this attack.`
      ));
    }
  }

  // HTTP Method
  const method = details.request_method || details.method || source.method || '';
  if (method && typeof method === 'string') {
    if (method.toUpperCase() === 'POST') {
      parts.push(pick(
        `📤 Se usó el método POST, lo que significa que el atacante intentó enviar datos a tu servidor.`,
        `📤 POST was used, meaning the attacker tried to send data to your server.`
      ));
    } else if (method.toUpperCase() === 'PUT' || method.toUpperCase() === 'DELETE') {
      parts.push(pick(
        `⚠️ Se usó el método ${method.toUpperCase()}, lo que indica un intento de modificar o eliminar recursos de tu web.`,
        `⚠️ ${method.toUpperCase()} was used, indicating an attempt to modify or delete resources on your site.`
      ));
    }
  }

  // Count / Metrics
  const count = alert.metrics?.count || details.count || details.attempt_count;
  if (count && Number(count) > 1) {
    parts.push(pick(
      `📊 Se han registrado ${count} intentos en total.`,
      `📊 ${count} attempts have been recorded in total.`
    ));
  }

  // Plugin slug
  const pluginSlug = details.plugin_slug || details.plugin || details.plugin_name;
  if (pluginSlug) {
    parts.push(pick(
      `🔌 El plugin involucrado es "${pluginSlug}".`,
      `🔌 The plugin involved is "${pluginSlug}".`
    ));
  }

  // Theme
  const theme = details.new_theme || details.old_theme || details.theme;
  if (theme && !pluginSlug) {
    parts.push(pick(
      `🎨 El tema involucrado es "${theme}".`,
      `🎨 The theme involved is "${theme}".`
    ));
  }

  // Old/New role
  const oldRole = details.old_role;
  const newRole = details.new_role;
  if (oldRole && newRole) {
    parts.push(pick(
      `🔄 El rol cambió de "${oldRole}" a "${newRole}". ${newRole === 'administrator' ? 'Esto da control total sobre la web.' : ''}`,
      `🔄 Role changed from "${oldRole}" to "${newRole}". ${newRole === 'administrator' ? 'This grants full control over the site.' : ''}`
    ));
  }

  // Version info
  const oldVersion = details.old_version || details.current_version;
  const newVersion = details.new_version || details.available_version || details.version;
  if (oldVersion && newVersion && oldVersion !== newVersion) {
    parts.push(pick(
      `📦 Versión cambió de ${oldVersion} a ${newVersion}.`,
      `📦 Version changed from ${oldVersion} to ${newVersion}.`
    ));
  }

  // CVE
  const cve = details.cve || details.cve_id || details.vulnerability_id;
  if (cve) {
    parts.push(pick(
      `🛡️ Esta vulnerabilidad está registrada públicamente como ${cve}. Los atacantes pueden buscar este código para encontrar instrucciones exactas de cómo explotarla.`,
      `🛡️ This vulnerability is publicly tracked as ${cve}. Attackers can look up this identifier to find exact exploitation instructions.`
    ));
  }

  // File changes
  const fileList = details.file_list_changed || details.files_changed || details.modified_files;
  if (fileList) {
    const files = Array.isArray(fileList) ? fileList : [fileList];
    if (files.length > 0) {
      parts.push(pick(
        `📁 Archivos afectados: ${files.slice(0, 5).join(', ')}${files.length > 5 ? ` y ${files.length - 5} más` : ''}.`,
        `📁 Affected files: ${files.slice(0, 5).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''}.`
      ));
    }
  }

  // Domain
  if (alert.domain) {
    parts.push(pick(
      `🌐 Tu dominio afectado: ${alert.domain}.`,
      `🌐 Affected domain: ${alert.domain}.`
    ));
  }

  // Attempt vs Success assessment (with blank line separator)
  parts.push('\n' + buildAttemptOrSuccessAssessment(alert));

  return parts;
}

/**
 * Determines whether the alert represents a blocked attempt or a successful attack,
 * and returns a human-readable explanation.
 */
function buildAttemptOrSuccessAssessment(alert: AlertData): string {
  const type = (alert.event_type || alert.alert_type || '').toLowerCase();
  const details = alert.details || {};
  const statusCode = details.status_code || details.response_code || details.http_status;
  const blocked = details.blocked === true || details.was_blocked === true || details.mitigated === true;
  const success = details.success === true || details.login_success === true;

  // Explicitly blocked
  if (blocked) {
    return pick(
      '✅ **Resultado: INTENTO BLOQUEADO.** Tu sistema de seguridad detectó y bloqueó este ataque. El atacante NO consiguió su objetivo. Tu web está protegida, pero conviene vigilar si hay más intentos.',
      '✅ **Result: ATTEMPT BLOCKED.** Your security system detected and blocked this attack. The attacker did NOT reach their goal. Your site is protected, but keep an eye out for further attempts.'
    );
  }

  // Explicitly successful
  if (success) {
    return pick(
      '🚨 **Resultado: ATAQUE EXITOSO.** El atacante consiguió su objetivo. Es necesario tomar medidas inmediatas: revisar los cambios realizados, cambiar contraseñas y verificar que no haya puertas traseras instaladas.',
      '🚨 **Result: ATTACK SUCCEEDED.** The attacker reached their goal. Immediate action is required: review the changes made, rotate passwords and verify there are no backdoors installed.'
    );
  }

  // HTTP status codes
  if (statusCode) {
    const code = Number(statusCode);
    if (code === 403 || code === 401 || code === 429) {
      return pick(
        '✅ **Resultado: INTENTO BLOQUEADO.** El servidor rechazó la petición del atacante (código ' + code + '). El ataque no tuvo éxito, pero el atacante podría seguir intentándolo.',
        '✅ **Result: ATTEMPT BLOCKED.** The server rejected the attacker\'s request (status ' + code + '). The attack did not succeed, but the attacker may keep trying.'
      );
    }
    if (code === 200 || code === 301 || code === 302) {
      return pick(
        '⚠️ **Resultado: POSIBLE ÉXITO.** El servidor respondió con código ' + code + ', lo que podría indicar que el atacante consiguió acceder al recurso. Revisa los logs y verifica que no se haya comprometido información.',
        '⚠️ **Result: POSSIBLE SUCCESS.** The server responded with status ' + code + ', which may indicate the attacker reached the resource. Review logs and verify that no data was compromised.'
      );
    }
    if (code === 404) {
      return pick(
        '✅ **Resultado: INTENTO FALLIDO.** El recurso que buscaba el atacante no existe en tu servidor (error 404). El ataque no tuvo éxito.',
        '✅ **Result: ATTEMPT FAILED.** The resource the attacker was looking for doesn\'t exist on your server (error 404). The attack did not succeed.'
      );
    }
    if (code >= 500) {
      return pick(
        '⚠️ **Resultado: INTENTO CON ERROR.** El servidor respondió con un error interno (' + code + '). Aunque el ataque probablemente no tuvo éxito, podría haber causado inestabilidad. Revisa los logs del servidor.',
        '⚠️ **Result: ATTEMPT ERRORED.** The server responded with an internal error (' + code + '). Although the attack likely didn\'t succeed, it may have caused instability. Review server logs.'
      );
    }
  }

  // Event-type based inference
  const succeededEventTypes = [
    'roles.privilege_escalation', 'privilege_escalation',
    'users.new_admin_created', 'new_admin_created',
    'user_management_alert',
    'plugin.installed_or_activated', 'plugin_activated',
    'plugin.deactivated_security', 'security_plugin_disabled',
    'theme.changed', 'theme_changed', 'theme_change_alert',
    'config.wp_config_modified', 'config.htaccess_modified',
    'config.debug_enabled',
    'options.siteurl_home_changed', 'options.suspicious_option_injection',
    'file.editor_used', 'file_editor_used', 'file_editor_alert',
    'uploads.php_created',
    'core.files_modified',
    'code.injection_theme_plugin',
    'roles.user_role_changed', 'roles.cap_map_changed',
    'auth.login_new_ip', 'login_new_ip', 'auth.success_from_new_ip',
    'auth.impossible_travel',
    'app_password.created',
    'elevated_default_role', 'user_registration_enabled',
    'permission_change_alert',
  ];

  const attemptEventTypes = [
    'auth.bruteforce', 'auth.bruteforce_ip', 'auth.bruteforce_user',
    'brute_force_alert', 'bruteforce_ip', 'bruteforce_user',
    'suspicious_query', 'suspicious_query_alert',
    'scanner_detected', 'scanner_detected_alert',
    'probe.sensitive_path_spike',
    'xmlrpc.mass_access',
    'rest.sensitive_route_access', 'restapi.sensitive_route_access',
    'uploads.suspicious_upload',
    'mail.spike',
    'auth.password_reset_spike', 'password_reset_spike',
    'auth.after_hours_admin_login',
  ];

  if (succeededEventTypes.some(t => type === t || type.includes(t))) {
    return pick(
      '🚨 **Resultado: ACCIÓN COMPLETADA.** Este evento indica que el cambio o acción YA se ha producido en tu web. No es solo un intento: alguien (legítimo o no) realizó esta acción. Verifica si fue alguien autorizado de tu equipo. Si no lo fue, actúa de inmediato.',
      '🚨 **Result: ACTION COMPLETED.** This event means the change or action HAS already happened on your site. It is not just an attempt: someone (authorized or not) performed this action. Confirm whether it was an authorized team member. If it wasn\'t, act immediately.'
    );
  }

  if (attemptEventTypes.some(t => type === t || type.includes(t))) {
    return pick(
      '🛡️ **Resultado: INTENTO DETECTADO.** Se ha detectado un intento de ataque, pero no hay indicios de que el atacante haya conseguido su objetivo. Tu sistema de seguridad lo ha identificado a tiempo. Mantén la vigilancia y considera bloquear la IP de origen.',
      '🛡️ **Result: ATTEMPT DETECTED.** An attack attempt was detected, but there is no indication the attacker reached their goal. Your security system identified it in time. Stay alert and consider blocking the source IP.'
    );
  }

  return pick(
    '⚠️ **Resultado: VERIFICACIÓN NECESARIA.** No se puede determinar automáticamente si este evento fue un intento fallido o exitoso. Revisa los detalles técnicos y los logs de tu servidor para confirmar si el atacante consiguió su objetivo.',
    '⚠️ **Result: VERIFICATION NEEDED.** It cannot be determined automatically whether this event was a failed or successful attempt. Review the technical details and server logs to confirm whether the attacker reached their goal.'
  );
}

/**
 * Generates a dynamic, contextual non-technical description
 * based on the alert type AND its specific details.
 */
export function buildNonTechnicalDescription(alertType: string, alert: AlertData, options?: { infoMode?: boolean }): string {
  if ([alertType, alert.event_type, alert.alert_type].includes('heartbeat_lost')) {
    const state = alert.details?.connection_state;
    const explanations: Record<string, [string, string]> = {
      plugin_signal_lost: [
        'La web respondió a la comprobación, pero no se pudo confirmar la comunicación del plugin. Una respuesta HTTP no confirma que toda la web funcione correctamente.',
        'The website responded to the check, but plugin communication could not be confirmed. An HTTP response does not confirm that the entire website is working correctly.',
      ],
      website_http_error: [
        'La comprobación recibió un error HTTP del servidor. Revisa el servicio y la comunicación del plugin.',
        'The check received an HTTP server error. Review the service and plugin communication.',
      ],
      website_unreachable: [
        'La comprobación no obtuvo respuesta desde SIEM WordPress. Puede existir un problema de disponibilidad o de acceso desde SIEM WordPress; esto no demuestra una caída global.',
        'The check received no response from SIEM WordPress. There may be an availability or access issue from SIEM WordPress; this does not establish a global outage.',
      ],
    };
    const explanation = typeof state === 'string' && Object.prototype.hasOwnProperty.call(explanations, state)
      ? explanations[state] : undefined;
    const parts = [pick(
      'Este aviso registra un retraso en la señal periódica del plugin. Por sí solo no demuestra una caída de la web ni un ataque.',
      'This notice records a delay in the plugin heartbeat. On its own, it does not establish a website outage or an attack.',
    ), explanation ? pick(...explanation) : pick(
      'Esta alerta no dispone de una comprobación externa concluyente. No se puede afirmar que la web esté caída.',
      'This alert has no conclusive external check. A website outage cannot be established.',
    ), pick(
      'Revisa WP-Cron, la caché y el acceso a la API de WordPress. El estado «Resuelta» indica el cierre de la alerta; no demuestra por sí solo que la conexión se haya recuperado.',
      'Review WP-Cron, caching and access to the WordPress API. The resolved status records closure of the alert; it does not by itself prove that the connection has recovered.',
    )];
    if (alert.domain) parts.push(pick(`Dominio: ${alert.domain}`, `Domain: ${alert.domain}`));
    return parts.join('\n\n');
  }
  if (alert.details?.mitigation_kind === 'automatic_request_pattern' && alert.details?.blocked === true && alert.details?.response_status === 403) {
    return pick(
      'SIEM WordPress ha bloqueado esta petición al alcanzar el umbral de la protección contra escáneres que ya estaba activada. El patrón combina la ruta solicitada, el agente declarado y el método. Las peticiones que coinciden se tratan conjuntamente aunque cambie la IP; las demás peticiones no se bloquean por esta decisión. No necesitas crear una regla adicional. La protección se aplica a solicitudes procesadas por WordPress y respeta las direcciones permitidas. El bloqueo no demuestra que hubiera una vulnerabilidad explotable ni una ejecución de código.',
      'SIEM WordPress blocked this request after reaching the threshold of the scanner protection that was already enabled. The pattern combines the requested path, declared user-agent and method. Matching requests are counted together even when the IP changes; this decision does not block other requests. No additional rule needs to be configured. Protection covers requests processed by WordPress and respects allowed addresses. Blocking does not establish an exploitable vulnerability or code execution.'
    );
  }
  if (isSuspiciousQueryType(alertType) || isSuspiciousQueryType(alert.event_type || alert.alert_type)) {
    return buildSuspiciousQueryDescription(alert, i18n?.language || 'es');
  }
  const isInfo = options?.infoMode || alert.severity === 'info';

  if (isInfo) {
    return buildInfoDescription(alertType, alert);
  }

  const baseDescription = ALERT_CATALOG[alertType]?.nonTechnicalDescription
    || pick('Se ha detectado un evento de seguridad en tu web.', 'A security event was detected on your site.');

  const contextualParts = buildContextualDetails(alert);

  if (contextualParts.length === 0) {
    return baseDescription;
  }

  return pick(
    `${baseDescription}\n\n**En esta alerta en concreto:**\n${contextualParts.join('\n')}`,
    `${baseDescription}\n\n**In this specific alert:**\n${contextualParts.join('\n')}`
  );
}

/**
 * Builds a simple, factual description for info-severity events.
 * No attacker language, no result/assessment section.
 */
function buildInfoDescription(alertType: string, alert: AlertData): string {
  const details = alert.details || {};
  const parts: string[] = [];

  const type = (alert.event_type || alert.alert_type || alertType || '').toLowerCase();

  if (type.includes('core_updated') || type.includes('auto_update')) {
    const oldV = details.old_version || details.from_version;
    const newV = details.new_version || details.to_version || details.version;
    parts.push(pick(
      `WordPress se ha actualizado automáticamente${oldV && newV ? ` de la versión ${oldV} a la ${newV}` : newV ? ` a la versión ${newV}` : ''}.`,
      `WordPress has been updated automatically${oldV && newV ? ` from version ${oldV} to ${newV}` : newV ? ` to version ${newV}` : ''}.`
    ));
  } else if (type.includes('plugin_updated') || type.includes('plugin_installed') || type.includes('plugin_activated') || type.includes('plugin_deactivated')) {
    const name = details.plugin_name || details.component_name || details.plugin || details.slug || '';
    const version = details.new_version || details.version || '';
    parts.push(pick(
      `Se ha ${type.includes('deactivated') ? 'desactivado' : type.includes('activated') ? 'activado' : type.includes('installed') ? 'instalado' : 'actualizado'} el plugin${name ? ` "${name}"` : ''}${version ? ` (versión ${version})` : ''}.`,
      `The plugin${name ? ` "${name}"` : ''}${version ? ` (version ${version})` : ''} has been ${type.includes('deactivated') ? 'deactivated' : type.includes('activated') ? 'activated' : type.includes('installed') ? 'installed' : 'updated'}.`
    ));
  } else if (type.includes('theme_updated') || type.includes('theme_changed') || type.includes('theme_installed')) {
    const name = details.theme_name || details.new_theme || details.theme || details.slug || '';
    parts.push(pick(
      `Se ha ${type.includes('installed') ? 'instalado' : type.includes('changed') ? 'cambiado' : 'actualizado'} el tema${name ? ` "${name}"` : ''}.`,
      `The theme${name ? ` "${name}"` : ''} has been ${type.includes('installed') ? 'installed' : type.includes('changed') ? 'changed' : 'updated'}.`
    ));
  } else if (type.includes('user_created') || type.includes('new_user')) {
    const username = details.username || details.user || alert.source?.username || '';
    const createdBy = details.created_by || '';
    parts.push(pick(
      `Se ha creado una nueva cuenta de usuario${username ? ` "${username}"` : ''}${createdBy ? ` por "${createdBy}"` : ''}.`,
      `A new user account${username ? ` "${username}"` : ''} has been created${createdBy ? ` by "${createdBy}"` : ''}.`
    ));
  } else if (type.includes('user_deleted') || type.includes('user_removed')) {
    const username = details.username || details.user || '';
    parts.push(pick(
      `Se ha eliminado la cuenta de usuario${username ? ` "${username}"` : ''}.`,
      `The user account${username ? ` "${username}"` : ''} has been deleted.`
    ));
  } else if (type.includes('login') || type.includes('auth')) {
    const username = details.username || alert.source?.username || '';
    parts.push(pick(
      `Se ha registrado un inicio de sesión${username ? ` del usuario "${username}"` : ''}.`,
      `A login has been recorded${username ? ` for user "${username}"` : ''}.`
    ));
  } else if (type.includes('backup')) {
    parts.push(pick('Se ha realizado una copia de seguridad del sitio.', 'A site backup has been completed.'));
  } else if (type.includes('config') || type.includes('settings')) {
    parts.push(pick('Se ha modificado una configuración del sitio.', 'A site configuration has been modified.'));
  } else {
    const summary = alert.summary || alert.description || '';
    parts.push(summary || pick(
      `Se ha registrado un evento informativo de tipo "${alertType}" en tu sitio.`,
      `An informational event of type "${alertType}" has been recorded on your site.`
    ));
  }

  if (alert.domain) {
    parts.push(pick(`🌐 Dominio: ${alert.domain}.`, `🌐 Domain: ${alert.domain}.`));
  }

  const ip = details.ip_address || details.ip || alert.source?.ip;
  if (ip) {
    parts.push(pick(`📍 Desde la IP: ${ip}.`, `📍 From IP: ${ip}.`));
  }

  const oldVersion = details.old_version || details.current_version || details.from_version;
  const newVersion = details.new_version || details.available_version || details.version || details.to_version;
  if (oldVersion && newVersion && oldVersion !== newVersion && !parts[0]?.includes(oldVersion)) {
    parts.push(pick(`📦 Versión: ${oldVersion} → ${newVersion}.`, `📦 Version: ${oldVersion} → ${newVersion}.`));
  }

  return parts.join('\n');
}
