// Fictional data for the /demo screens
import { Alert, Site, KPIData } from '@/types';

// Simulated domains
export const DEMO_SITES: Site[] = [
  {
    id: 'site-1',
    domain: 'agency.example',
    name: 'Creative Agency',
    environment: 'prod',
    client: 'Creative Agency Ltd',
    tags: ['ecommerce', 'woocommerce'],
    status: 'connected',
    plugin_version: '2.1.4',
    last_heartbeat: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    queue_size: 2,
    last_delivery: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
    api_key: 'demo_key_1',
    favicon: '🏢',
    criticalAlerts: 1,
    openAlerts: 5
  },
  {
    id: 'site-2', 
    domain: 'blog.example',
    name: 'Corporate Blog',
    environment: 'prod',
    client: 'Publishing Group',
    tags: ['blog', 'corporate'],
    status: 'connected',
    plugin_version: '2.1.4',
    last_heartbeat: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
    queue_size: 0,
    last_delivery: new Date(Date.now() - 1 * 60 * 1000).toISOString(),
    api_key: 'demo_key_2',
    favicon: '📝',
    criticalAlerts: 0,
    openAlerts: 2
  },
  {
    id: 'site-3',
    domain: 'shop.example',
    name: 'Online Shop',
    environment: 'prod',
    client: 'Online Shop Ltd',
    tags: ['ecommerce', 'shop'],
    status: 'no_heartbeat',
    plugin_version: '2.1.2',
    last_heartbeat: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
    queue_size: 15,
    last_delivery: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
    api_key: 'demo_key_3',
    favicon: '🛒',
    criticalAlerts: 2,
    openAlerts: 8
  },
  {
    id: 'site-4',
    domain: 'company.example',
    name: 'Company Site',
    environment: 'prod',
    client: 'Company Site',
    tags: ['security', 'monitoring'],
    status: 'connected',
    plugin_version: '2.1.4',
    last_heartbeat: new Date(Date.now() - 1 * 60 * 1000).toISOString(),
    queue_size: 1,
    last_delivery: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
    api_key: 'demo_key_4',
    favicon: '🎨',
    criticalAlerts: 0,
    openAlerts: 1
  }
];

// Simulated alerts - Based on event types SIEM WordPress currently reports
export const DEMO_ALERTS: Alert[] = [
  // === OPEN ===
  {
    id: 'alert-1',
    ts: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
    site: 'site-1',
    alert_type: 'php_file_uploaded',
    severity: 'critical',
    state: 'open',
    actor: {
      ip: '198.51.100.61',
      ua: 'Mozilla/5.0 (compatible; suspicious-bot/1.0)'
    },
    object: {
      type: 'file',
      id: 'shell.php',
      path: '/wp-content/uploads/2024/01/shell.php'
    },
    details: {
      key: 'webshell_detected_sha256_8f4e3c2b1a9d7e6f5c4b3a291807f6e5d4c3b2a1908f7e6d5c4b3a291807f6e5',
      filename: 'shell.php',
      file_name: 'shell.php',
      file_path: '/var/www/agency.example/wp-content/uploads/2024/01/shell.php',
      absolute_path: '/var/www/agency.example/wp-content/uploads/2024/01/shell.php',
      relative_path: '2024/01/shell.php',
      file_sha256: '8f4e3c2b1a9d7e6f5c4b3a291807f6e5d4c3b2a1908f7e6d5c4b3a291807f6e5',
      file_md5: '5d41402abc4b2a76b9719d911017c592',
      hash_algorithm: 'sha256',
      hash: '8f4e3c2b1a9d7e6f5c4b3a291807f6e5d4c3b2a1908f7e6d5c4b3a291807f6e5',
      file_mime_type: 'application/x-httpd-php',
      file_size: 18432,
      contains_php_code: true
    },
    evidence: [
      'PHP file found in the uploads directory',
      'Contains suspicious functions: ev\u0061l($_P\u004fST[\'cmd\'])',
      'MD5 hash: 5d41402abc4b2a76b9719d911017c592'
    ],
    remediation: 'ISOLATE the file now. Do NOT delete it: it is forensic evidence. Move it to quarantine and scan the whole site.',
    dedupe_key: 'php_upload_shell.php',
    notes: [],
    history: [
      {
        ts: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      }
    ],
    summary: 'Web shell found in uploads - possible full compromise'
  },
  {
    id: 'alert-2',
    ts: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
    site: 'site-3',
    alert_type: 'auth.bruteforce',
    severity: 'critical',
    state: 'open',
    actor: {
      ip: '203.0.113.45',
      ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    },
    object: {
      type: 'login',
      id: 'wp-login.php'
    },
    details: {
      key: 'brute_force_42_attempts_breach_confirmed'
    },
    evidence: [
      '42 failed attempts from the same IP',
      'Target user: admin',
      'POST /wp-login.php - 401 Unauthorized x42',
      'Successful login after the failed attempts - BREACH CONFIRMED'
    ],
    remediation: 'CRITICAL: possible breach. Block the IP now, force an admin password change, revoke all active sessions, turn on 2FA.',
    dedupe_key: 'bruteforce_203.0.113.45',
    notes: [],
    history: [
      {
        ts: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      }
    ],
    summary: 'Successful brute force - admin account compromised'
  },
  {
    id: 'alert-3',
    ts: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
    site: 'site-1',
    alert_type: 'file.editor_usage',
    severity: 'critical',
    state: 'open',
    actor: {
      ip: '198.51.100.23',
      user_id: 'user_123',
      username: 'admin'
    },
    object: {
      type: 'file',
      id: 'functions.php',
      path: '/wp-content/themes/twentytwentyfour/functions.php'
    },
    details: {
      key: 'theme_editor_backdoor_injection'
    },
    evidence: [
      'functions.php modified through the web editor',
      'Suspicious code added: ev\u0061l(base64_dec\u006fde($_P\u004fST[\'cmd\']))',
      'Access outside working hours: 02:34 AM',
      'Unknown source IP'
    ],
    remediation: 'Revert the changes now. Compare with a clean backup. Disable the editor: define(\'DISALLOW_FILE_EDIT\', true) in wp-config.php',
    dedupe_key: 'file_editor_functions.php',
    notes: [],
    history: [
      {
        ts: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      }
    ],
    summary: 'Backdoor injected through the theme editor - RCE detected'
  },
  {
    id: 'alert-4',
    ts: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    site: 'site-3',
    alert_type: 'core.update_available_critical',
    severity: 'critical',
    state: 'open',
    actor: {
      ip: 'system'
    },
    object: {
      type: 'core',
      id: 'wordpress'
    },
    details: {
      current_version: '6.4.1',
      fixed_in: '6.4.3'
    },
    evidence: [
      'WordPress 6.4.1 installed',
      'Security update 6.4.3 available',
      '45 days since the update was released',
      'The site still runs an old core version'
    ],
    remediation: 'Update WordPress to 6.4.3 and check compatibility afterwards.',
    dedupe_key: 'core_update_6.4.3',
    notes: [],
    history: [
      {
        ts: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      }
    ],
    summary: 'Critical WordPress update pending'
  },
  {
    id: 'alert-5',
    ts: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
    site: 'site-1',
    alert_type: 'plugin.installed_or_activated',
    severity: 'high',
    state: 'open',
    actor: {
      ip: '192.0.2.100',
      user_id: 'user_123',
      username: 'admin'
    },
    object: {
      type: 'plugin',
      id: 'wp-file-manager',
      path: '/wp-content/plugins/wp-file-manager'
    },
    details: {
      key: 'suspicious_plugin_unknown_source'
    },
    evidence: [
      'Plugin "wp-file-manager" installed from an unknown source',
      'Not in the official repository',
      '777 permissions detected',
      'Capabilities: file upload, delete, execute'
    ],
    remediation: 'Check who installed the plugin, confirm where it comes from and deactivate it if it is not justified.',
    dedupe_key: 'plugin_install_wp-file-manager',
    notes: [],
    history: [
      {
        ts: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      }
    ],
    summary: 'Plugin from an unverified source installed'
  },
  {
    id: 'alert-6',
    ts: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
    site: 'site-2',
    alert_type: 'config.exposed_backup_files',
    severity: 'high',
    state: 'open',
    actor: {
      ip: '192.0.2.50',
      user_id: 'user_456',
      username: 'editor'
    },
    object: {
      type: 'file',
      id: 'wp-config.php',
      path: '/wp-config.php'
    },
    details: {
      key: 'permissions_777_config_file'
    },
    evidence: [
      'wp-config.php permissions changed to 777',
      'File is now world-writable',
      'Contains database credentials',
      'Change made by a non-admin user'
    ],
    remediation: 'Restore permissions to 640 now. Check other files. Verify the integrity of wp-config.php.',
    dedupe_key: 'permission_wp-config.php',
    notes: [],
    history: [
      {
        ts: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      }
    ],
    summary: 'Insecure permissions on wp-config.php - credentials exposed'
  },
  
  // === ACKNOWLEDGED ===
  {
    id: 'alert-7',
    ts: new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString(),
    site: 'site-2',
    alert_type: 'auth.bruteforce',
    severity: 'high',
    state: 'ack',
    actor: {
      ip: '203.0.113.34',
      ua: 'python-requests/2.28.0'
    },
    object: {
      type: 'login',
      id: 'wp-login.php'
    },
    details: {
      key: 'dictionary_attack_18_attempts_tor'
    },
    evidence: [
      '18 failed attempts detected',
      'Dictionary pattern detected',
      'Automated User-Agent: python-requests',
      'Tor exit node IP'
    ],
    remediation: 'Block the IP in the firewall. Add a CAPTCHA. Consider fail2ban.',
    dedupe_key: 'bruteforce_203.0.113.34',
    notes: [
      {
        by: 'Analyst 1',
        ts: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
        text: 'IP blocked in Cloudflare. Setting up rate limiting.'
      }
    ],
    history: [
      {
        ts: new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      },
      {
        ts: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
        action: 'acknowledged',
        by: 'Analyst 1',
        reason: 'IP blocked, monitoring'
      }
    ],
    summary: 'Dictionary attack from a Tor exit node'
  },
  {
    id: 'alert-8',
    ts: new Date(Date.now() - 8 * 60 * 60 * 1000).toISOString(),
    site: 'site-1',
    alert_type: 'users.new_admin_created',
    severity: 'high',
    state: 'ack',
    actor: {
      ip: '192.0.2.75',
      user_id: 'user_789',
      username: 'developer'
    },
    object: {
      type: 'user',
      id: 'user_999',
      path: 'backup_admin'
    },
    details: {
      key: 'unauthorized_admin_temp_email'
    },
    evidence: [
      'User "backup_admin" created with the administrator role',
      'Suspicious disposable e-mail address',
      'Created outside working hours: 11:45 PM',
      'Created by: developer (should not create admins)'
    ],
    remediation: 'Suspend the user now. Check the authorization. Require two approvals to create admins.',
    dedupe_key: 'new_admin_user_999',
    notes: [
      {
        by: 'Analyst 2',
        ts: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(),
        text: 'Contacting the developer to check. User suspended as a precaution.'
      }
    ],
    history: [
      {
        ts: new Date(Date.now() - 8 * 60 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      },
      {
        ts: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(),
        action: 'acknowledged',
        by: 'Analyst 2',
        reason: 'User suspended, checking whether it is legitimate'
      }
    ],
    summary: 'Unauthorized admin created with a disposable e-mail'
  },
  {
    id: 'alert-9',
    ts: new Date(Date.now() - 10 * 60 * 60 * 1000).toISOString(),
    site: 'site-3',
    alert_type: 'plugin.deactivated_security',
    severity: 'medium',
    state: 'ack',
    actor: {
      ip: '192.0.2.100',
      user_id: 'user_123',
      username: 'admin'
    },
    object: {
      type: 'plugin',
      id: 'wordfence',
      path: '/wp-content/plugins/wordfence'
    },
    details: {
      key: 'security_plugin_disabled'
    },
    evidence: [
      'Wordfence deactivated manually',
      'User: admin',
      'No other security plugin active',
      'The site is now unprotected'
    ],
    remediation: 'Reactivate Wordfence. Ask the admin why it was turned off. Add a policy against disabling security plugins.',
    dedupe_key: 'plugin_deactivated_wordfence',
    notes: [
      {
        by: 'Analyst 3',
        ts: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString(),
        text: 'The admin says it was for troubleshooting. Arranging reactivation after the tests.'
      }
    ],
    history: [
      {
        ts: new Date(Date.now() - 10 * 60 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      },
      {
        ts: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString(),
        action: 'acknowledged',
        by: 'Analyst 3',
        reason: 'Authorized troubleshooting, reactivation pending'
      }
    ],
    summary: 'Wordfence security plugin deactivated'
  },
  {
    id: 'alert-10',
    ts: new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString(),
    site: 'site-2',
    alert_type: 'restapi.sensitive_route_access',
    severity: 'medium',
    state: 'ack',
    actor: {
      ip: '198.51.100.34',
      ua: 'sqlmap/1.6'
    },
    object: {
      type: 'request',
      id: 'sql_injection_attempt',
      path: '/wp-admin/admin-ajax.php'
    },
    details: {
      key: 'sql_injection_blocked_by_waf'
    },
    evidence: [
      'SQL injection detected: UNION SELECT * FROM wp_users',
      'User-Agent: sqlmap/1.6 (attack tool)',
      'Request blocked by the WAF',
      '15 similar attempts in 5 minutes'
    ],
    remediation: 'IP already blocked by the WAF. Check that plugins are up to date. Review the database logs.',
    dedupe_key: 'sql_injection_198.51.100.34',
    notes: [
      {
        by: 'Analyst 4',
        ts: new Date(Date.now() - 9 * 60 * 60 * 1000).toISOString(),
        text: 'The WAF blocked every attempt. Reviewing logs - no sign of success.'
      }
    ],
    history: [
      {
        ts: new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      },
      {
        ts: new Date(Date.now() - 9 * 60 * 60 * 1000).toISOString(),
        action: 'acknowledged',
        by: 'Analyst 4',
        reason: 'Attack blocked, no compromise found'
      }
    ],
    summary: 'SQL injection blocked - automated scan detected'
  },

  // === RESOLVED ===
  {
    id: 'alert-11',
    ts: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    site: 'site-1',
    alert_type: 'core_security_update',
    severity: 'medium',
    state: 'resolved',
    actor: {
      ip: 'system'
    },
    object: {
      type: 'core',
      id: 'wordpress'
    },
    details: {
      key: 'auto_updated_6.4.3'
    },
    evidence: [
      'WordPress 6.4.2 detected',
      'Update 6.4.3 available',
      'Update applied'
    ],
    remediation: 'Update completed',
    dedupe_key: 'core_update_6.4.3_site1',
    notes: [
      {
        by: 'Automatic system',
        ts: new Date(Date.now() - 22 * 60 * 60 * 1000).toISOString(),
        text: 'Update applied automatically. Post-update tests: OK'
      }
    ],
    history: [
      {
        ts: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      },
      {
        ts: new Date(Date.now() - 22 * 60 * 60 * 1000).toISOString(),
        action: 'resolved',
        by: 'Automatic system',
        reason: 'Update applied'
      }
    ],
    summary: 'WordPress updated to version 6.4.3'
  },
  {
    id: 'alert-12',
    ts: new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString(),
    site: 'site-2',
    alert_type: 'users.new_admin_created',
    severity: 'high',
    state: 'resolved',
    actor: {
      ip: '192.0.2.50',
      user_id: 'user_456',
      username: 'site_owner'
    },
    object: {
      type: 'user',
      id: 'user_555',
      path: 'content_manager'
    },
    details: {
      key: 'authorized_admin_creation'
    },
    evidence: [
      'User "content_manager" created with the administrator role',
      'Created by: site_owner',
      'Valid company e-mail: manager@blog.example'
    ],
    remediation: 'Check completed - authorized user',
    dedupe_key: 'new_admin_user_555',
    notes: [
      {
        by: 'Analyst 2',
        ts: new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString(),
        text: 'Confirmed with management. User authorized to manage content. Ticket #1234'
      }
    ],
    history: [
      {
        ts: new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      },
      {
        ts: new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString(),
        action: 'resolved',
        by: 'Analyst 2',
        reason: 'User authorized by management - Ticket #1234'
      }
    ],
    summary: 'New authorized administrator: content_manager'
  },
  {
    id: 'alert-13',
    ts: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
    site: 'site-4',
    alert_type: 'auth.bruteforce',
    severity: 'medium',
    state: 'resolved',
    actor: {
      ip: '198.51.100.89',
      ua: 'Mozilla/5.0'
    },
    object: {
      type: 'login',
      id: 'wp-login.php'
    },
    details: {
      key: 'auto_blocked_8_attempts'
    },
    evidence: [
      '8 failed attempts detected',
      'IP blocked automatically by fail2ban',
      'No further activity'
    ],
    remediation: 'Automatic block worked',
    dedupe_key: 'bruteforce_198.51.100.89',
    notes: [
      {
        by: 'fail2ban',
        ts: new Date(Date.now() - 47 * 60 * 60 * 1000).toISOString(),
        text: 'IP blocked automatically for 24h. Monitoring.'
      }
    ],
    history: [
      {
        ts: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      },
      {
        ts: new Date(Date.now() - 47 * 60 * 60 * 1000).toISOString(),
        action: 'resolved',
        by: 'fail2ban',
        reason: 'IP blocked automatically, no compromise'
      }
    ],
    summary: 'Brute-force attempt mitigated automatically'
  },
  {
    id: 'alert-14',
    ts: new Date(Date.now() - 60 * 60 * 60 * 1000).toISOString(),
    site: 'site-3',
    alert_type: 'plugin_activated',
    severity: 'low',
    state: 'resolved',
    actor: {
      ip: '192.0.2.100',
      user_id: 'user_123',
      username: 'admin'
    },
    object: {
      type: 'plugin',
      id: 'akismet',
      path: '/wp-content/plugins/akismet'
    },
    details: {
      key: 'plugin_updated_5.3.1'
    },
    evidence: [
      'Akismet plugin updated',
      'Version 5.2 -> 5.3.1',
      'Update from the official repository',
      'Checksums verified: OK'
    ],
    remediation: 'Legitimate update completed',
    dedupe_key: 'plugin_update_akismet',
    notes: [
      {
        by: 'Automatic system',
        ts: new Date(Date.now() - 59 * 60 * 60 * 1000).toISOString(),
        text: 'Automatic update applied. Functional tests: PASS'
      }
    ],
    history: [
      {
        ts: new Date(Date.now() - 60 * 60 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      },
      {
        ts: new Date(Date.now() - 59 * 60 * 60 * 1000).toISOString(),
        action: 'resolved',
        by: 'Automatic system',
        reason: 'Legitimate update verified'
      }
    ],
    summary: 'Akismet plugin updated'
  },
  {
    id: 'alert-15',
    ts: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString(),
    site: 'site-4',
    alert_type: 'theme_changed',
    severity: 'low',
    state: 'resolved',
    actor: {
      ip: '192.0.2.80',
      user_id: 'user_101',
      username: 'designer'
    },
    object: {
      type: 'theme',
      id: 'twentytwentyfour',
      path: '/wp-content/themes/twentytwentyfour'
    },
    details: {
      key: 'theme_activated_authorized'
    },
    evidence: [
      'Twenty Twenty-Four theme activated',
      'Official WordPress theme',
      'Change authorized in ticket #5678'
    ],
    remediation: 'Change authorized and verified',
    dedupe_key: 'theme_change_twentytwentyfour',
    notes: [
      {
        by: 'Analyst 2',
        ts: new Date(Date.now() - 70 * 60 * 60 * 1000).toISOString(),
        text: 'Theme changed as part of the approved redesign. Backup made beforehand.'
      }
    ],
    history: [
      {
        ts: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString(),
        action: 'created',
        by: 'system'
      },
      {
        ts: new Date(Date.now() - 70 * 60 * 60 * 1000).toISOString(),
        action: 'resolved',
        by: 'Analyst 2',
        reason: 'Change authorized - Ticket #5678'
      }
    ],
    summary: 'Theme changed as part of the approved redesign'
  }
];

// KPI Data for dashboard
export const DEMO_KPIS: KPIData = {
  totalAlerts: 16,
  criticalPercentage: 18.75
};

// Advanced demo data for charts and metrics
export const DEMO_ALERTS_OVER_TIME = [
  { date: '2024-01-01', critical: 2, high: 4, medium: 8, low: 12 },
  { date: '2024-01-02', critical: 1, high: 6, medium: 10, low: 15 },
  { date: '2024-01-03', critical: 3, high: 5, medium: 7, low: 18 },
  { date: '2024-01-04', critical: 4, high: 8, medium: 12, low: 10 },
  { date: '2024-01-05', critical: 2, high: 7, medium: 9, low: 14 },
  { date: '2024-01-06', critical: 1, high: 4, medium: 11, low: 16 },
  { date: '2024-01-07', critical: 3, high: 9, medium: 6, low: 13 }
];

export const DEMO_HOURLY_TRENDS = [
  { hour: '00:00', alerts: 2, trend: 'stable' as const },
  { hour: '01:00', alerts: 1, trend: 'down' as const },
  { hour: '02:00', alerts: 3, trend: 'up' as const },
  { hour: '03:00', alerts: 1, trend: 'down' as const },
  { hour: '04:00', alerts: 0, trend: 'down' as const },
  { hour: '05:00', alerts: 2, trend: 'up' as const },
  { hour: '06:00', alerts: 4, trend: 'up' as const },
  { hour: '07:00', alerts: 7, trend: 'up' as const },
  { hour: '08:00', alerts: 12, trend: 'up' as const },
  { hour: '09:00', alerts: 15, trend: 'up' as const },
  { hour: '10:00', alerts: 18, trend: 'up' as const },
  { hour: '11:00', alerts: 16, trend: 'down' as const },
  { hour: '12:00', alerts: 14, trend: 'down' as const },
  { hour: '13:00', alerts: 11, trend: 'down' as const },
  { hour: '14:00', alerts: 9, trend: 'down' as const },
  { hour: '15:00', alerts: 13, trend: 'up' as const },
  { hour: '16:00', alerts: 17, trend: 'up' as const },
  { hour: '17:00', alerts: 19, trend: 'up' as const },
  { hour: '18:00', alerts: 15, trend: 'down' as const },
  { hour: '19:00', alerts: 12, trend: 'down' as const },
  { hour: '20:00', alerts: 8, trend: 'down' as const },
  { hour: '21:00', alerts: 6, trend: 'down' as const },
  { hour: '22:00', alerts: 4, trend: 'down' as const },
  { hour: '23:00', alerts: 3, trend: 'down' as const }
];

export const DEMO_SEVERITY_DISTRIBUTION = [
  { name: 'Critical', value: 3, color: 'hsl(0 84% 60%)' },
  { name: 'High', value: 6, color: 'hsl(25 95% 53%)' },
  { name: 'Medium', value: 4, color: 'hsl(43 96% 56%)' },
  { name: 'Low', value: 3, color: 'hsl(215 16% 65%)' }
];

export const DEMO_TOP_ALERT_TYPES = [
  { type: 'php_file_uploaded', count: 8 },
  { type: 'auth.bruteforce', count: 6 },
  { type: 'core.update_available_critical', count: 4 },
  { type: 'users.new_admin_created', count: 3 },
  { type: 'plugin.deactivated_security', count: 2 }
];

export const DEMO_TOP_ACTORS = [
  { ip: '203.0.113.45', count: 12 },
  { ip: '198.51.100.23', count: 8 },
  { ip: '192.0.2.156', count: 6 },
  { ip: '203.0.113.78', count: 4 },
  { ip: '198.51.100.89', count: 3 }
];

export const DEMO_ADVANCED_KPIS = {
  alertsLast24h: 8,
  alertsLast7d: 45,
  resolutionRate: 85
};
