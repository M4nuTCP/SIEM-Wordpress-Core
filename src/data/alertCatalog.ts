import { SUSPICIOUS_QUERY_COPY } from '../../supabase/functions/_shared/suspicious-query-presentation';
// Comprehensive WordPress Security Alert Catalog
// Title, severity, description and mitigation of every alert the plugin can send

export interface AlertInfo {
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  description: string;
  mitigation: string;
  nonTechnicalDescription: string;
  params?: string[];
  thresholds?: {
    [key: string]: number | string;
  };
}

// Complete list of all possible event types in the system
export const ALL_EVENT_TYPES = [
  'auth.bruteforce',
  'auth.success_from_new_ip',
  'brute_force_alert',
  'roles.privilege_escalation',
  'users.new_admin_created',
  'user_management_alert',
  'plugin.installed_or_activated',
  'plugin.deactivated_security',
  'plugin.vuln_match',
  'plugin_activated',
  'plugin_deactivated',
  'plugin_updated',
  'plugin_change_alert',
  'theme_change_alert',
  'core.update_available_critical',
  'core_update_alert',
  'check_component_update',
  'file.editor_usage',
  'file.editor_enabled',
  'file_editor_alert',
  'file_editor_used',
  'file_security_alert',
  'config.exposed_backup_files',
  'config_diff_viewer',
  'restapi.sensitive_route_access',
  'suspicious_query',
  'suspicious_query_alert',
  'scanner_detected',
  'scanner_detected_alert',
  'permission_change_alert',
  'system_notification',
  'system.site_unpaired',
  'system.heartbeat_timeout',
  'system.auto_update_plugin',
  'system.auto_update_theme',
  'system.manual_update_plugin',
  'system.manual_update_theme',
  'system.auto_update_state_changed',
  'generic_alert',
] as const;

import i18n from '@/i18n';
import { ALERT_CATALOG_EN, SEVERITY_LABELS_EN } from './alertCatalog.en';

const ALERT_CATALOG_ES: Record<string, AlertInfo> = {
  // ── Authentication & Brute Force ──────────────────────────
  'auth.bruteforce': {
    title: 'Bruteforce por IP',
    severity: 'high',
    description: '≥5 logins fallidos desde la misma IP en ≤10 min.',
    mitigation: 'Bloquear IP temporal, subir complejidad, activar reCAPTCHA/2FA, limitar intentos.',
    nonTechnicalDescription: 'Alguien está intentando adivinar la contraseña de acceso a tu web probando cientos de combinaciones de forma automática desde un ordenador. Es como si alguien probara miles de llaves en la cerradura de tu casa hasta encontrar la correcta. El atacante quiere entrar en el panel de administración para tomar control total de tu web: cambiar contenido, robar datos de clientes, o usarla para atacar otras webs.',
    params: ['Intentos mínimos', 'Ventana de tiempo (min)'],
    thresholds: { minAttempts: 5, timeWindow: 10 }
  },
  'auth.success_from_new_ip': {
    title: 'Login desde IP nueva',
    severity: 'medium',
    description: 'Inicio de sesión correcto de un usuario desde IP nunca vista.',
    mitigation: 'Revisar actividad de la cuenta, forzar 2FA, limitar sesiones.',
    nonTechnicalDescription: 'Alguien ha iniciado sesión en tu web desde una ubicación geográfica o un dispositivo que nunca antes había utilizado. Puede ser algo normal (si estás de viaje o has cambiado de ordenador), pero también puede significar que alguien ha conseguido tu contraseña y está accediendo a tu web desde otro lugar. Verifica si fuiste tú quien inició sesión.',
    params: ['Días para IP conocida'],
    thresholds: { ipHistoryDays: 30 }
  },
  'brute_force_alert': {
    title: 'Detección de ataque de fuerza bruta',
    severity: 'high',
    description: 'Múltiples intentos de inicio de sesión fallidos detectados desde una o varias IPs.',
    mitigation: 'Bloquear IPs sospechosas, activar 2FA, implementar límite de intentos.',
    nonTechnicalDescription: 'Tu web está siendo atacada activamente: uno o varios ordenadores están enviando continuamente combinaciones de usuario y contraseña a tu página de login para intentar encontrar una que funcione. Es uno de los ataques más comunes en Internet. Los atacantes usan programas que prueban miles de contraseñas por minuto. Si tienen éxito, podrían controlar tu web, robar información de tus clientes o instalar software malicioso.',
    params: []
  },
  'bruteforce_ip': {
    title: 'Bruteforce por IP (Legacy)',
    severity: 'high',
    description: '≥5 logins fallidos desde la misma IP en ≤10 min.',
    mitigation: 'Bloquear IP temporal, subir complejidad, activar reCAPTCHA/2FA, limitar intentos.',
    nonTechnicalDescription: 'Un ordenador específico está enviando repetidamente intentos de login a tu web. El atacante utiliza programas automáticos que prueban diccionarios de contraseñas comunes (como "admin123", "password", etc.) hasta dar con la correcta. Su objetivo es obtener acceso al panel de administración de tu WordPress.',
    params: ['Intentos mínimos', 'Ventana de tiempo (min)'],
    thresholds: { minAttempts: 5, timeWindow: 10 }
  },
  'bruteforce_user': {
    title: 'Bruteforce por usuario',
    severity: 'medium',
    description: '≥8 logins fallidos al mismo usuario en ≤10 min.',
    mitigation: 'Forzar cambio de contraseña del usuario, revisar exposición del login, 2FA.',
    nonTechnicalDescription: 'El atacante ya conoce el nombre de usuario de una cuenta de tu web (probablemente lo obtuvo de la API pública o adivinó "admin") y ahora está probando miles de contraseñas diferentes para esa cuenta específica. Es un ataque dirigido: saben a quién quieren hackear y solo les falta la contraseña.',
    params: ['Intentos mínimos', 'Ventana de tiempo (min)'],
    thresholds: { minAttempts: 8, timeWindow: 10 }
  },
  'login_new_ip': {
    title: 'Login desde IP nueva',
    severity: 'medium',
    description: 'Inicio de sesión correcto de un usuario desde IP nunca vista.',
    mitigation: 'Revisar actividad de la cuenta, forzar 2FA, limitar sesiones.',
    nonTechnicalDescription: 'Se ha producido un inicio de sesión exitoso desde un lugar o dispositivo desconocido. Si no has sido tú, es posible que alguien haya conseguido tus credenciales (por ejemplo, si reutilizas la misma contraseña en otro servicio que fue hackeado) y esté accediendo a tu web desde su ordenador.',
    params: ['Días para IP conocida'],
    thresholds: { ipHistoryDays: 30 }
  },
  'password_reset_spike': {
    title: 'Pico de reseteos de contraseña',
    severity: 'medium',
    description: '>3 solicitudes de "olvidé mi contraseña" en ≤5 min.',
    mitigation: 'Aplicar rate-limit al endpoint, CAPTCHA, revisar orígenes.',
    nonTechnicalDescription: 'Alguien está solicitando muchos restablecimientos de contraseña en muy poco tiempo. El atacante puede estar intentando inundar la bandeja de entrada de un usuario con emails de restablecimiento para confundirlo, o bien está probando diferentes direcciones de email para averiguar qué cuentas existen en tu web. También podría intentar interceptar el enlace de restablecimiento.',
    params: ['Intentos mínimos', 'Ventana de tiempo (min)'],
    thresholds: { minRequests: 3, timeWindow: 5 }
  },

  // ── User & Role Management ──────────────────────────────
  'roles.privilege_escalation': {
    title: 'Escalada de privilegios',
    severity: 'critical',
    description: 'Un usuario adquiere capacidades de administración (p.ej. manage_options).',
    mitigation: 'Revertir rol, forzar cambio de contraseña, revisar plugins recientes.',
    nonTechnicalDescription: 'Un usuario que antes solo podía escribir artículos o editar su perfil ahora tiene permisos de administrador total. Es como si un cajero de tu tienda se hubiera dado a sí mismo las llaves de la caja fuerte, el almacén y la oficina del director. Esto casi siempre indica que un atacante ha explotado una vulnerabilidad para darse permisos que no le corresponden y así tener control total de tu web.',
    params: []
  },
  'users.new_admin_created': {
    title: 'Nuevo administrador creado',
    severity: 'high',
    description: 'Se crea un usuario con rol administrador.',
    mitigation: 'Validar petición, revisar auditoría, rotar credenciales.',
    nonTechnicalDescription: 'Se ha creado una nueva cuenta con permisos de administrador, lo que le da control absoluto sobre tu web: puede cambiar el contenido, instalar programas, acceder a datos de clientes y borrar todo. Si no lo ha hecho alguien de tu equipo, un atacante puede haberse creado esta cuenta como "puerta trasera" para poder volver a entrar incluso si descubres el ataque y cambias las contraseñas.',
    params: []
  },
  'new_admin_created': {
    title: 'Nuevo administrador creado',
    severity: 'high',
    description: 'Se crea un usuario con rol administrador.',
    mitigation: 'Validar petición, revisar auditoría, rotar credenciales.',
    nonTechnicalDescription: 'Se ha creado una cuenta con el nivel de acceso más alto posible en tu web. Un atacante que consigue crear una cuenta de administrador tiene control total: puede modificar contenido, robar datos, instalar código malicioso y crear más puertas traseras para volver a entrar en el futuro.',
    params: []
  },
  'privilege_escalation': {
    title: 'Escalada de privilegios',
    severity: 'critical',
    description: 'Un usuario adquiere capacidades de administración (p.ej. manage_options).',
    mitigation: 'Revertir rol, forzar cambio de contraseña, revisar plugins recientes.',
    nonTechnicalDescription: 'Un usuario con permisos limitados ha conseguido obtener permisos de administrador sin autorización. Es como si un empleado con acceso solo a la recepción ahora pudiera abrir todas las puertas del edificio. El atacante aprovecha fallos en plugins o en WordPress para elevar sus privilegios y tomar control completo de tu sitio.',
    params: []
  },
  'user_management_alert': {
    title: 'Gestión de cuentas de usuario',
    severity: 'high',
    description: 'Cambios en cuentas de usuario: creación, eliminación o modificación de roles.',
    mitigation: 'Revisar cambios, validar usuarios nuevos, auditar permisos.',
    nonTechnicalDescription: 'Se han realizado cambios en las cuentas de usuario de tu web: se ha creado, eliminado o modificado alguna cuenta. Si estos cambios no los ha hecho alguien de tu equipo, un atacante podría estar creando cuentas para acceder a tu web, eliminando cuentas legítimas para bloquearte, o cambiando permisos para darse más control.',
    params: []
  },
  'elevated_default_role': {
    title: 'Rol por defecto elevado',
    severity: 'high',
    description: 'default_role ≠ subscriber.',
    mitigation: 'Restaurar subscriber, auditar cuentas nuevas.',
    nonTechnicalDescription: 'Tu web está configurada para dar permisos elevados a cualquier persona que se registre. Normalmente, un nuevo usuario debería tener el rol más básico (suscriptor). Si el rol por defecto es "editor" o "administrador", cualquier persona que se registre tendrá acceso a funciones que no debería, como editar contenido o gestionar tu web.',
    params: []
  },
  'user_registration_enabled': {
    title: 'Registro de usuarios habilitado',
    severity: 'medium',
    description: 'users_can_register = 1.',
    mitigation: 'Desactivar si no es requerido, proteger formulario con CAPTCHA/2FA.',
    nonTechnicalDescription: 'Cualquier persona en Internet puede crear una cuenta en tu web. Si tu sitio no necesita que los visitantes se registren (por ejemplo, si es una web corporativa o un blog sin comunidad), esta opción abierta permite que atacantes creen cuentas que luego pueden usar para buscar vulnerabilidades desde dentro.',
    params: []
  },
  'admin_user_exists': {
    title: 'Usuario "admin" existe',
    severity: 'low',
    description: 'Cuenta con username admin.',
    mitigation: 'Renombrar usuario, usar alias no predecible.',
    nonTechnicalDescription: 'Tu web tiene un usuario llamado "admin". Este es el nombre de usuario más predecible del mundo y el primero que prueban todos los atacantes automáticos. Es como tener una cerradura con la etiqueta "la llave está debajo del felpudo". Cambiarlo a otro nombre reduce drásticamente los intentos de hackeo.',
    params: []
  },

  // ── Plugins & Themes ────────────────────────────────────
  'plugin.installed_or_activated': {
    title: 'Plugin activado/instalado',
    severity: 'medium',
    description: 'Activación o instalación de un plugin.',
    mitigation: 'Verificar autoría, revisar permisos y compatibilidad.',
    nonTechnicalDescription: 'Se ha instalado o activado una extensión (plugin) en tu web. Los plugins son como aplicaciones que añaden funcionalidades, pero un plugin malicioso o de origen dudoso podría contener código oculto que roba datos de tus clientes, muestra publicidad no deseada, redirige a los visitantes a webs fraudulentas o abre una puerta trasera para que el atacante entre cuando quiera.',
    params: []
  },
  'plugin.deactivated_security': {
    title: 'Plugin de seguridad desactivado',
    severity: 'high',
    description: 'Se desactiva un plugin marcado como "seguridad".',
    mitigation: 'Reactivar de inmediato, investigar motivo y logs de cambios.',
    nonTechnicalDescription: 'Se ha desactivado un plugin que protege tu web contra ataques. Es exactamente como si alguien desconectara la alarma antirrobo de tu casa antes de entrar a robar. Los atacantes suelen desactivar las herramientas de seguridad como primer paso para poder operar libremente sin ser detectados. Tu web queda completamente desprotegida mientras este plugin esté apagado.',
    params: []
  },
  'plugin.vuln_match': {
    title: 'Vulnerabilidad conocida en plugin (CVE)',
    severity: 'critical',
    description: 'Versión instalada cruza con CVE alta/crit. (requiere API externa)',
    mitigation: 'Actualizar/mitigar, desactivar temporalmente, parche vendor.',
    nonTechnicalDescription: 'Uno de los plugins que tienes instalado tiene un fallo de seguridad grave que es conocido públicamente (tiene un código CVE asignado). Esto significa que existen instrucciones publicadas en Internet sobre cómo explotar este fallo. Los atacantes usan programas automáticos que buscan webs con este plugin vulnerable y las hackean masivamente. Es como tener una puerta con un defecto de fábrica que todos los ladrones conocen.',
    params: ['CVSS mínimo'],
    thresholds: { cvssThreshold: 7.0 }
  },
  'plugin_activated': {
    title: 'Plugin activado/instalado',
    severity: 'medium',
    description: 'Activación o instalación de un plugin.',
    mitigation: 'Verificar autoría, revisar permisos y compatibilidad.',
    nonTechnicalDescription: 'Se ha activado o instalado un plugin. Verifica que es de una fuente confiable y que alguien autorizado de tu equipo lo ha instalado. Los plugins de origen desconocido pueden contener código malicioso que infecte tu web.',
    params: []
  },
  'security_plugin_disabled': {
    title: 'Plugin de seguridad desactivado',
    severity: 'high',
    description: 'Se desactiva un plugin marcado como "seguridad".',
    mitigation: 'Reactivar de inmediato, investigar motivo y logs de cambios.',
    nonTechnicalDescription: 'Una herramienta de protección de tu web ha sido apagada. Si no lo has hecho tú, un atacante podría estar deshabilitando la seguridad como paso previo a un ataque más grande. Tu web queda expuesta hasta que se reactive.',
    params: []
  },
  'plugin_change_alert': {
    title: 'Detección de cambios en plugins',
    severity: 'medium',
    description: 'Instalación, activación, desactivación o actualización de plugins.',
    mitigation: 'Verificar legitimidad del cambio, revisar plugin instalado, hacer backup.',
    nonTechnicalDescription: 'Se ha producido un cambio en los plugins de tu web (instalar uno nuevo, activar, desactivar o actualizar). Cada cambio en los plugins puede afectar a la seguridad y funcionamiento de tu sitio. Confirma que alguien autorizado realizó este cambio y que el plugin proviene de una fuente confiable.',
    params: []
  },
  'plugin_cve': {
    title: 'Vulnerabilidad conocida en plugin (CVE)',
    severity: 'critical',
    description: 'Versión instalada cruza con CVE alta/crit. (requiere API externa)',
    mitigation: 'Actualizar/mitigar, desactivar temporalmente, parche vendor.',
    nonTechnicalDescription: 'Un plugin de tu web tiene un fallo de seguridad grave documentado públicamente. Los hackers tienen herramientas automáticas que rastrean millones de webs buscando exactamente este fallo para explotarlo. Actualizar el plugin cierra esta puerta. Si no hay actualización disponible, desactívalo temporalmente.',
    params: ['CVSS mínimo'],
    thresholds: { cvssThreshold: 7.0 }
  },
  'plugin_outdated': {
    title: 'Plugin desactualizado',
    severity: 'medium',
    description: 'Plugin no está en su última versión disponible.',
    mitigation: 'Actualizar a la última versión disponible. Probar en entorno de staging primero. Realizar backup previo.',
    nonTechnicalDescription: 'Uno de los plugins de tu web tiene una versión más nueva disponible que no has instalado. Las actualizaciones suelen incluir correcciones de fallos de seguridad. Usar versiones antiguas es como no poner el parche a un agujero que el fabricante ya reparó: los atacantes saben dónde está el agujero y lo aprovechan.',
    params: ['Versión actual', 'Versión disponible', 'Delta de versión']
  },
  'theme_change_alert': {
    title: 'Detección de cambios en temas',
    severity: 'medium',
    description: 'Instalación, activación o actualización de temas.',
    mitigation: 'Verificar legitimidad del tema, revisar archivos del tema, hacer backup.',
    nonTechnicalDescription: 'Se ha cambiado, instalado o actualizado el tema (diseño visual) de tu web. Los temas también pueden contener código ejecutable. Un tema de origen dudoso o "pirata" (nulled) suele incluir puertas traseras ocultas que permiten al atacante acceder a tu web sin que lo sepas.',
    params: []
  },
  'theme_cve': {
    title: 'Vulnerabilidad conocida en tema (CVE)',
    severity: 'high',
    description: 'Versión del tema cruza con CVE alta/crit. (requiere API externa)',
    mitigation: 'Actualizar/mitigar, tema hijo seguro, parches.',
    nonTechnicalDescription: 'El tema (diseño) de tu web tiene un fallo de seguridad público y documentado. Los atacantes pueden usar este fallo para inyectar código malicioso, robar datos o tomar control de tu web. Actualiza el tema lo antes posible o cambia a uno seguro.',
    params: ['CVSS mínimo'],
    thresholds: { cvssThreshold: 7.0 }
  },
  'theme_changed': {
    title: 'Cambio de tema activo',
    severity: 'medium',
    description: 'Se activa un tema distinto.',
    mitigation: 'Validar cambio, revisar plantillas y funciones.',
    nonTechnicalDescription: 'El diseño visual de tu web ha sido cambiado a uno diferente. Si no lo has hecho tú, un atacante podría haber instalado un tema con código malicioso incluido que le permite controlar tu sitio o redirigir a tus visitantes a páginas fraudulentas.',
    params: []
  },
  'theme_outdated': {
    title: 'Tema desactualizado',
    severity: 'medium',
    description: 'Tema no está en su última versión disponible.',
    mitigation: 'Actualizar a la última versión. Realizar backup previo y probar en staging. Revisar tema hijo si aplica.',
    nonTechnicalDescription: 'El tema de tu web no está actualizado. Al igual que los plugins, los temas reciben actualizaciones que corrigen fallos de seguridad. Mantenerlo desactualizado expone tu web a vulnerabilidades que los atacantes ya conocen y explotan de forma automatizada.',
    params: ['Versión actual', 'Versión disponible', 'Delta de versión']
  },

  // ── Core & Updates ──────────────────────────────────────
  'core.update_available_critical': {
    title: 'Core con actualización de seguridad disponible',
    severity: 'high',
    description: 'Versión del core con parche crítico pendiente.',
    mitigation: 'Actualizar core, probar en staging, backup previo.',
    nonTechnicalDescription: 'Existe una actualización de seguridad importante para WordPress que aún no has instalado. Las actualizaciones de seguridad corrigen fallos que los atacantes ya están explotando activamente en miles de webs. No actualizar es como dejar la puerta de tu casa abierta sabiendo que hay ladrones en el barrio.',
    params: []
  },
  'core_update_alert': {
    title: 'Actualización / downgrade del core de WordPress',
    severity: 'high',
    description: 'Cambio en la versión del core de WordPress.',
    mitigation: 'Verificar que la actualización sea legítima, hacer backup, probar en staging.',
    nonTechnicalDescription: 'La versión de WordPress de tu web ha cambiado. Si se ha actualizado, normalmente es positivo. Pero si la versión ha bajado (downgrade), es muy sospechoso: un atacante podría estar volviendo a una versión antigua que tiene fallos de seguridad conocidos para poder explotarlos y hackear tu web.',
    params: []
  },
  'core_security_update': {
    title: 'Core con actualización de seguridad disponible',
    severity: 'high',
    description: 'Versión del core con parche crítico pendiente.',
    mitigation: 'Actualizar core, probar en staging, backup previo.',
    nonTechnicalDescription: 'Tu versión de WordPress tiene fallos de seguridad conocidos que ya fueron corregidos en una versión más nueva. Los atacantes tienen listas actualizadas de qué fallos afectan a cada versión y lanzan ataques masivos contra webs que no actualizan. Actualizar cierra estas puertas.',
    params: []
  },

  // ── File Security ───────────────────────────────────────
  'file.editor_usage': {
    title: 'Uso del editor de archivos',
    severity: 'medium',
    description: 'Se abre el editor de plugins/temas en el admin.',
    mitigation: 'Definir DISALLOW_FILE_EDIT=true, usar control de versiones.',
    nonTechnicalDescription: 'Alguien ha usado el editor de código interno de WordPress para modificar directamente los archivos de tu web desde el navegador. Esto es peligroso porque un atacante que consiga acceso al panel de administración puede usar este editor para insertar código malicioso (puertas traseras, redirecciones a webs de phishing, mineros de criptomonedas, etc.) directamente en los archivos de tu web.',
    params: []
  },
  'file.editor_enabled': {
    title: 'Editor de archivos habilitado',
    severity: 'medium',
    description: 'DISALLOW_FILE_EDIT desactivado en producción.',
    mitigation: 'Activar DISALLOW_FILE_EDIT en wp-config.php.',
    nonTechnicalDescription: 'El editor de código interno de WordPress está activado en tu web. Esto permite que cualquier administrador modifique el código fuente directamente desde el navegador. Si un atacante consigue acceso admin (por ejemplo, mediante fuerza bruta), lo primero que hará es usar este editor para insertar código malicioso. Desactivarlo elimina esta vía de ataque.',
    params: []
  },
  'file_editor_used': {
    title: 'Uso del editor de archivos',
    severity: 'medium',
    description: 'Se abre el editor de plugins/temas en el admin.',
    mitigation: 'Definir DISALLOW_FILE_EDIT=true, usar control de versiones.',
    nonTechnicalDescription: 'Alguien ha editado el código de tu web directamente desde el panel de administración. Si fue un atacante, puede haber insertado código para robar datos de formularios, redirigir visitantes a webs falsas, o crear una puerta trasera invisible que le permita volver a entrar en cualquier momento.',
    params: []
  },
  'file_editor_alert': {
    title: 'Acceso / modificación del editor de archivos',
    severity: 'high',
    description: 'Uso del editor de archivos de WordPress para modificar plugins o temas.',
    mitigation: 'Desactivar editor con DISALLOW_FILE_EDIT, usar FTP/SSH para cambios.',
    nonTechnicalDescription: 'Se ha utilizado el editor de código de WordPress para cambiar archivos de plugins o del tema. Un atacante que accede a este editor puede insertar código que robe las contraseñas que tus usuarios escriben en formularios, redirija a tus clientes a webs fraudulentas, o instale malware que infecte los dispositivos de quienes visitan tu página.',
    params: []
  },
  'file_security_alert': {
    title: 'Detección de subida de archivos PHP',
    severity: 'critical',
    description: 'Intento de subir archivos PHP u otros archivos potencialmente peligrosos.',
    mitigation: 'Bloquear subida, revisar permisos de usuarios, escanear archivos existentes.',
    nonTechnicalDescription: 'Alguien ha intentado subir un archivo ejecutable (PHP) a tu web, probablemente disfrazado como una imagen o documento. Los archivos PHP son programas que se ejecutan en tu servidor. Si un atacante consigue subir uno, puede usarlo como "control remoto" para ejecutar cualquier acción en tu web: robar la base de datos completa, instalar malware, enviar spam desde tu servidor, o usar tu web como plataforma para atacar otras.',
    params: []
  },
  'suspicious_upload': {
    title: 'Subida sospechosa a uploads',
    severity: 'high',
    description: 'Intento de subir .php o MIME inconsistente (firma "GIF89a+PHP", etc.).',
    mitigation: 'Bloquear subida, revisar cuentas con permiso de subir, reglas de servidor.',
    nonTechnicalDescription: 'Alguien ha intentado subir un archivo peligroso disfrazado como una imagen o documento normal. La técnica es engañar al sistema haciéndole creer que es una imagen (GIF, JPG) cuando en realidad contiene código ejecutable oculto. Si tiene éxito, el atacante obtiene una "puerta trasera" en tu servidor que le permite ejecutar cualquier comando de forma remota.',
    params: []
  },
  'core_integrity_breach': {
    title: 'Integridad del core alterada',
    severity: 'critical',
    description: 'Hashes del core no coinciden con checksums oficiales.',
    mitigation: 'Reinstalar core, comparar diffs, buscar webshells.',
    nonTechnicalDescription: 'Los archivos fundamentales de WordPress han sido modificados sin autorización. Cada archivo de WordPress tiene una "huella digital" oficial, y los de tu web ya no coinciden. Esto significa que alguien ha alterado el código base de tu web, probablemente para insertar una "webshell" (un panel de control oculto que permite al atacante ejecutar cualquier acción en tu servidor sin necesitar contraseña).',
    params: []
  },

  // ── Configuration ───────────────────────────────────────
  'config.exposed_backup_files': {
    title: 'Backups de wp-config expuestos',
    severity: 'critical',
    description: 'Respuesta 200 a wp-config.php.bak/.old/.zip.',
    mitigation: 'Eliminar/renombrar, bloquear por servidor, revisar copias.',
    nonTechnicalDescription: 'El archivo de configuración de tu web (que contiene las contraseñas de la base de datos, claves secretas y otros datos sensibles) está accesible públicamente en Internet. Cualquier persona puede descargarlo escribiendo la URL correcta en su navegador. Con esta información, un atacante puede acceder directamente a toda tu base de datos, leer datos de clientes, modificar contenido y tomar control total de tu sitio.',
    params: []
  },
  'option.siteurl_or_home_changed': {
    title: 'Cambio de siteurl/home',
    severity: 'high',
    description: 'Modificación de URLs base del sitio.',
    mitigation: 'Confirmar cambio, revisar redirecciones y credenciales.',
    nonTechnicalDescription: 'La dirección principal de tu web ha sido modificada. Un atacante puede cambiar esta dirección para redirigir a todos tus visitantes a una web falsa que imite la tuya (phishing), robando contraseñas y datos de pago de tus clientes sin que ellos se den cuenta.',
    params: []
  },
  'siteurl_changed': {
    title: 'Cambio de siteurl/home',
    severity: 'high',
    description: 'Modificación de URLs base del sitio.',
    mitigation: 'Confirmar cambio, revisar redirecciones y credenciales.',
    nonTechnicalDescription: 'La dirección web de tu sitio ha sido cambiada. Si no lo has hecho tú, un atacante podría estar redirigiendo a tus visitantes a una web falsa idéntica a la tuya para robar sus datos personales, contraseñas o información de pago.',
    params: []
  },

  // ── Network & API ───────────────────────────────────────
  'restapi.sensitive_route_access': {
    title: 'Acceso REST sensible sin autenticación',
    severity: 'medium',
    description: 'Petición anónima a rutas como /wp/v2/users.',
    mitigation: 'Restringir rutas, añadir autenticación o deslistar campos.',
    nonTechnicalDescription: 'Alguien está consultando la "API" de tu web (un canal de comunicación automático) para obtener información interna sin necesidad de identificarse. Por ejemplo, puede obtener la lista completa de usuarios registrados, sus nombres y otra información. Los atacantes usan esta información para preparar ataques dirigidos: sabiendo los nombres de usuario, pueden lanzar ataques de fuerza bruta mucho más efectivos.',
    params: []
  },
  'rest_access_no_auth': {
    title: 'Acceso REST sensible sin autenticación',
    severity: 'medium',
    description: 'Petición anónima a rutas como /wp/v2/users.',
    mitigation: 'Restringir rutas, añadir autenticación o deslistar campos.',
    nonTechnicalDescription: 'Tu web está revelando información interna (lista de usuarios, emails, etc.) a cualquier persona que la solicite, sin pedir ninguna identificación. Los atacantes recopilan esta información como fase de reconocimiento antes de lanzar un ataque dirigido.',
    params: []
  },
  'suspicious_query': {
    title: 'Petición sospechosa detectada',
    severity: 'high',
    description: 'Coincidencia con una regla de detección de patrones sospechosos.',
    mitigation: 'Revisar la petición y los registros; aplicar mitigaciones proporcionales a la evidencia.',
    nonTechnicalDescription: SUSPICIOUS_QUERY_COPY.es,
    params: []
  },
  'suspicious_query_alert': {
    title: 'Detección de peticiones sospechosas',
    severity: 'high',
    description: 'Coincidencia con una regla de detección de patrones sospechosos.',
    mitigation: 'Revisar la petición y los registros; aplicar mitigaciones proporcionales a la evidencia.',
    nonTechnicalDescription: SUSPICIOUS_QUERY_COPY.es,
    params: []
  },
  'scanner_detected': {
    title: 'Escáner de seguridad detectado',
    severity: 'medium',
    description: 'Detección de herramientas de escaneo analizando el sitio.',
    mitigation: 'Bloquear IP del escáner, ocultar versión de WordPress, activar WAF.',
    nonTechnicalDescription: 'Se ha detectado que alguien está usando herramientas automáticas (como WPScan, Nikto o similares) para analizar tu web en busca de puntos débiles. Es la fase de "reconocimiento" de un ataque: el atacante mapea tu web buscando plugins vulnerables, versiones desactualizadas, archivos expuestos y cualquier puerta de entrada. Es como si un ladrón estuviera estudiando tu casa, probando puertas y ventanas antes de intentar entrar.',
    params: []
  },
  'scanner_detected_alert': {
    title: 'Detección de escáner de seguridad',
    severity: 'medium',
    description: 'Detección de herramientas de escaneo (WPScan, Nikto, etc.) analizando el sitio.',
    mitigation: 'Bloquear IP del escáner, ocultar versión de WordPress, activar WAF.',
    nonTechnicalDescription: 'Herramientas automáticas de hacking están analizando tu web. Estas herramientas prueban sistemáticamente miles de vulnerabilidades conocidas en cuestión de minutos: comprueban qué versión de WordPress usas, qué plugins tienes, si hay archivos sensibles expuestos, si la API está abierta, etc. El atacante usa esta información para planificar un ataque preciso. Bloquear la IP del escáner detiene este reconocimiento.',
    params: []
  },

  // ── Other Security Events ───────────────────────────────
  'permission_change_alert': {
    title: 'Cambio de permisos de archivos',
    severity: 'medium',
    description: 'Cambio en los permisos de archivos o directorios del sitio.',
    mitigation: 'Revisar permisos, restaurar configuración correcta.',
    nonTechnicalDescription: 'Se han cambiado los permisos de acceso a archivos de tu web. Los permisos controlan quién puede leer, modificar o ejecutar cada archivo. Un atacante puede cambiar permisos para poder escribir en archivos que normalmente están protegidos (como los de configuración), o para hacer ejecutables archivos que no deberían serlo (como imágenes que en realidad contienen código malicioso).',
    params: []
  },
  'email_spike': {
    title: 'Pico de emails salientes',
    severity: 'medium',
    description: '>N llamadas a wp_mail() en ≤10 min.',
    mitigation: 'Revisar colas/malware SMTP, limitar tasa, SPF/DKIM correctos.',
    nonTechnicalDescription: 'Tu web está enviando una cantidad anormalmente alta de emails en poco tiempo. Esto puede significar que un atacante ha conseguido inyectar código en tu web y la está usando como plataforma para enviar miles de emails de spam o phishing (emails fraudulentos que imitan a bancos, tiendas, etc. para robar datos). Además de ser ilegal, esto puede hacer que tu dominio sea incluido en listas negras y que los emails legítimos de tu negocio dejen de llegar a tus clientes.',
    params: ['Emails mínimos', 'Ventana de tiempo (min)'],
    thresholds: { minEmails: 20, timeWindow: 10 }
  },
  'directory_listing': {
    title: 'Directory listing en uploads',
    severity: 'medium',
    description: 'Índice de /wp-content/uploads/ accesible.',
    mitigation: 'Añadir index.php vacío o reglas Options -Indexes.',
    nonTechnicalDescription: 'Cualquier persona puede ver un listado completo de todos los archivos subidos a tu web (imágenes, documentos, PDFs, etc.) simplemente visitando una URL específica. Es como dejar la puerta del almacén abierta con un inventario pegado en la pared. Los atacantes pueden encontrar archivos sensibles, backups con datos privados o documentos confidenciales que no deberían ser públicos.',
    params: []
  },
  'app_password_created': {
    title: 'Credencial de "Application Password" creada',
    severity: 'medium',
    description: 'Se genera API password para un usuario (WP Core).',
    mitigation: 'Validar necesidad, rotar o revocar, exigir 2FA.',
    nonTechnicalDescription: 'Se ha generado una contraseña especial de aplicación que permite a programas externos conectarse a tu web de forma automática sin necesidad del login normal. Si un atacante crea una de estas contraseñas, tiene una puerta trasera permanente: puede acceder a tu web mediante la API incluso si cambias la contraseña principal del usuario. Es como crear una llave maestra secreta que funciona aunque cambies la cerradura.',
    params: []
  },

  // ── Generic / System ────────────────────────────────────
  'generic_alert': {
    title: 'Alerta genérica',
    severity: 'medium',
    description: 'Evento de seguridad detectado por el plugin.',
    mitigation: 'Revisar los detalles de la alerta y actuar según la situación.',
    nonTechnicalDescription: 'Se ha detectado un evento de seguridad en tu web que no encaja exactamente en las categorías habituales. Revisa la sección de detalles técnicos de esta alerta para entender qué tipo de actividad se ha detectado, desde qué dirección IP se originó y qué parte de tu web se vio afectada. Si no reconoces la actividad, trátalo como sospechoso.',
    params: []
  },

  // ── Auto-Update Events (Info) ─────────────────────────────
  'system.auto_update_plugin': {
    title: 'Plugin actualizado automáticamente',
    severity: 'low',
    description: 'Un plugin de WordPress ha sido actualizado automáticamente por el sistema.',
    mitigation: 'Verificar que la nueva versión funciona correctamente y no introduce vulnerabilidades.',
    nonTechnicalDescription: 'Tu web ha actualizado automáticamente uno de sus plugins (complementos). Las actualizaciones automáticas mantienen tu web segura al instalar parches de seguridad sin necesidad de intervención manual. Revisa que todo funcione correctamente tras la actualización.',
    params: []
  },
  'system.auto_update_theme': {
    title: 'Tema actualizado automáticamente',
    severity: 'low',
    description: 'Un tema de WordPress ha sido actualizado automáticamente por el sistema.',
    mitigation: 'Verificar que el diseño y funcionalidad del sitio no se han visto afectados.',
    nonTechnicalDescription: 'Tu web ha actualizado automáticamente su tema (diseño). Las actualizaciones de temas suelen incluir correcciones de seguridad y mejoras de compatibilidad. Revisa que el aspecto visual de tu web sigue siendo correcto tras la actualización.',
    params: []
  },
  'system.manual_update_plugin': {
    title: 'Plugin actualizado manualmente desde SIEM',
    severity: 'low',
    description: 'Un plugin ha sido actualizado remotamente desde el panel SIEM de SIEM WordPress.',
    mitigation: 'Verificar que la nueva versión funciona correctamente.',
    nonTechnicalDescription: 'Has actualizado un plugin de tu web directamente desde el panel de seguridad SIEM WordPress. La actualización se ha enviado al plugin y se ha aplicado en tu sitio WordPress de forma remota.',
    params: []
  },
  'system.manual_update_theme': {
    title: 'Tema actualizado manualmente desde SIEM',
    severity: 'low',
    description: 'Un tema ha sido actualizado remotamente desde el panel SIEM de SIEM WordPress.',
    mitigation: 'Verificar que el diseño del sitio no se ha visto afectado.',
    nonTechnicalDescription: 'Has actualizado un tema de tu web directamente desde el panel de seguridad SIEM WordPress. La actualización se ha enviado al plugin y se ha aplicado en tu sitio WordPress de forma remota.',
    params: []
  },
  'system.auto_update_state_changed': {
    title: 'Estado de actualizaciones automáticas cambiado',
    severity: 'info',
    description: 'El administrador ha cambiado el estado de las actualizaciones automáticas desde el panel de WordPress.',
    mitigation: 'Verificar que el cambio fue intencional y que la configuración coincide con la política de la organización.',
    nonTechnicalDescription: 'El administrador de tu web ha activado o desactivado las actualizaciones automáticas directamente desde el panel de WordPress. El SIEM ha sincronizado este cambio automáticamente.',
    params: []
  },
};

export const SEVERITY_COLORS = {
  critical: 'bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/20',
  high: 'bg-orange-500/10 text-orange-700 dark:text-orange-400 border-orange-500/20',
  medium: 'bg-yellow-500/10 text-yellow-700 dark:text-yellow-400 border-yellow-500/20',
  low: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20'
};

const SEVERITY_LABELS_ES = {
  critical: 'Crítica',
  high: 'Alta',
  medium: 'Media',
  low: 'Baja'
};

const isEnglish = () => (i18n?.language || 'es').startsWith('en');

// Proxy that dispatches reads to the ES or EN catalog based on the current
// i18next language. Keeps existing consumer code (direct index access,
// Object.keys / Object.entries / Object.values) working unchanged.
export const ALERT_CATALOG: Record<string, AlertInfo> = new Proxy({} as Record<string, AlertInfo>, {
  get(_t, key: string | symbol) {
    const source = isEnglish() ? ALERT_CATALOG_EN : ALERT_CATALOG_ES;
    return (source as any)[key];
  },
  has(_t, key: string | symbol) {
    const source = isEnglish() ? ALERT_CATALOG_EN : ALERT_CATALOG_ES;
    return key in (source as any);
  },
  ownKeys() {
    const source = isEnglish() ? ALERT_CATALOG_EN : ALERT_CATALOG_ES;
    return Reflect.ownKeys(source as any);
  },
  getOwnPropertyDescriptor(_t, key: string | symbol) {
    const source = isEnglish() ? ALERT_CATALOG_EN : ALERT_CATALOG_ES;
    return Reflect.getOwnPropertyDescriptor(source as any, key);
  }
});

export const SEVERITY_LABELS: Record<'critical' | 'high' | 'medium' | 'low', string> = new Proxy(
  {} as Record<'critical' | 'high' | 'medium' | 'low', string>,
  {
    get(_t, key: string | symbol) {
      const source = isEnglish() ? SEVERITY_LABELS_EN : SEVERITY_LABELS_ES;
      return (source as any)[key];
    },
    ownKeys() {
      const source = isEnglish() ? SEVERITY_LABELS_EN : SEVERITY_LABELS_ES;
      return Reflect.ownKeys(source as any);
    },
    getOwnPropertyDescriptor(_t, key: string | symbol) {
      const source = isEnglish() ? SEVERITY_LABELS_EN : SEVERITY_LABELS_ES;
      return Reflect.getOwnPropertyDescriptor(source as any, key);
    }
  }
);

export const SEVERITY_ICONS = {
  critical: '🔴',
  high: '🟠',
  medium: '🟡',
  low: '🔵'
};
