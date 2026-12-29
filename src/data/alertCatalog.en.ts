import { SUSPICIOUS_QUERY_COPY } from '../../supabase/functions/_shared/suspicious-query-presentation';
// English mirror of alertCatalog.ts — same shape, translated content.
import type { AlertInfo } from './alertCatalog';

export const ALERT_CATALOG_EN: Record<string, AlertInfo> = {
  'auth.bruteforce': {
    title: 'Brute force by IP',
    severity: 'high',
    description: '≥5 failed logins from the same IP within ≤10 min.',
    mitigation: 'Temporarily block the IP, raise password complexity, enable reCAPTCHA/2FA, limit attempts.',
    nonTechnicalDescription: 'Someone is trying to guess the password to access your website by testing hundreds of combinations automatically from a computer. It is as if someone were trying thousands of keys on your front-door lock until they find the right one. The attacker wants to get into the admin panel to take full control of your site: change content, steal customer data, or use it to attack other sites.',
    params: ['Minimum attempts', 'Time window (min)'],
    thresholds: { minAttempts: 5, timeWindow: 10 }
  },
  'auth.success_from_new_ip': {
    title: 'Login from new IP',
    severity: 'medium',
    description: 'Successful login from a never-seen IP.',
    mitigation: 'Review account activity, enforce 2FA, limit sessions.',
    nonTechnicalDescription: 'Someone logged into your site from a geographic location or a device that had never been used before. This may be legitimate (you are traveling, changed computers, etc.) but it can also mean someone obtained your password and is accessing your site from elsewhere. Verify that it was really you.',
    params: ['Days for known IP'],
    thresholds: { ipHistoryDays: 30 }
  },
  'brute_force_alert': {
    title: 'Brute force attack detection',
    severity: 'high',
    description: 'Multiple failed login attempts detected from one or more IPs.',
    mitigation: 'Block suspicious IPs, enable 2FA, apply attempt limits.',
    nonTechnicalDescription: 'Your site is being actively attacked: one or more computers are continuously sending username/password combinations to your login page to find one that works. It is one of the most common attacks on the Internet. Attackers use programs that try thousands of passwords per minute. If they succeed, they could control your site, steal customer information or install malware.',
    params: []
  },
  'bruteforce_ip': {
    title: 'Brute force by IP (Legacy)',
    severity: 'high',
    description: '≥5 failed logins from the same IP within ≤10 min.',
    mitigation: 'Temporarily block the IP, raise password complexity, enable reCAPTCHA/2FA, limit attempts.',
    nonTechnicalDescription: 'A specific computer is repeatedly sending login attempts to your site. The attacker uses automated programs that try dictionaries of common passwords (like "admin123", "password", etc.) until they find a match. Their goal is to get into the WordPress admin panel.',
    params: ['Minimum attempts', 'Time window (min)'],
    thresholds: { minAttempts: 5, timeWindow: 10 }
  },
  'bruteforce_user': {
    title: 'Brute force by user',
    severity: 'medium',
    description: '≥8 failed logins on the same user within ≤10 min.',
    mitigation: 'Force password change for the user, review login exposure, 2FA.',
    nonTechnicalDescription: 'The attacker already knows the username of an account on your site (probably from the public API or by guessing "admin") and is now trying thousands of different passwords for that specific account. This is a targeted attack: they know who they want to hack and only the password is missing.',
    params: ['Minimum attempts', 'Time window (min)'],
    thresholds: { minAttempts: 8, timeWindow: 10 }
  },
  'login_new_ip': {
    title: 'Login from new IP',
    severity: 'medium',
    description: 'Successful login from a never-seen IP.',
    mitigation: 'Review account activity, enforce 2FA, limit sessions.',
    nonTechnicalDescription: 'A successful login has occurred from an unknown place or device. If it wasn\'t you, someone may have obtained your credentials (for example, if you reuse the same password on another service that was hacked) and is accessing your site from their own computer.',
    params: ['Days for known IP'],
    thresholds: { ipHistoryDays: 30 }
  },
  'password_reset_spike': {
    title: 'Spike of password resets',
    severity: 'medium',
    description: '>3 "forgot password" requests within ≤5 min.',
    mitigation: 'Apply rate-limit to the endpoint, CAPTCHA, review sources.',
    nonTechnicalDescription: 'Someone is requesting many password resets in a very short time. The attacker may be trying to flood a user\'s inbox with reset emails to confuse them, or probing different email addresses to find which accounts exist on your site. They may also try to intercept the reset link.',
    params: ['Minimum attempts', 'Time window (min)'],
    thresholds: { minRequests: 3, timeWindow: 5 }
  },
  'roles.privilege_escalation': {
    title: 'Privilege escalation',
    severity: 'critical',
    description: 'A user acquires administrative capabilities (e.g. manage_options).',
    mitigation: 'Revert role, force password change, review recent plugins.',
    nonTechnicalDescription: 'A user who used to only write posts or edit their profile now has full administrator permissions. It is as if a store clerk had given themselves the keys to the safe, the warehouse and the manager\'s office. This almost always means an attacker exploited a vulnerability to grant themselves permissions they should not have, so they can fully control your site.',
    params: []
  },
  'users.new_admin_created': {
    title: 'New administrator created',
    severity: 'high',
    description: 'A user with the administrator role has been created.',
    mitigation: 'Validate request, review audit trail, rotate credentials.',
    nonTechnicalDescription: 'A new account has been created with administrator permissions, granting full control over your site: they can change content, install software, access customer data and delete everything. If your team didn\'t do this, an attacker may have created this account as a "back door" so they can return even after you discover the attack and change passwords.',
    params: []
  },
  'new_admin_created': {
    title: 'New administrator created',
    severity: 'high',
    description: 'A user with the administrator role has been created.',
    mitigation: 'Validate request, review audit trail, rotate credentials.',
    nonTechnicalDescription: 'An account has been created with the highest possible access level on your site. An attacker who manages to create an administrator account has full control: they can modify content, steal data, install malicious code and create more back doors to return in the future.',
    params: []
  },
  'privilege_escalation': {
    title: 'Privilege escalation',
    severity: 'critical',
    description: 'A user acquires administrative capabilities (e.g. manage_options).',
    mitigation: 'Revert role, force password change, review recent plugins.',
    nonTechnicalDescription: 'A user with limited permissions has obtained administrator permissions without authorization. It is as if an employee with access only to the reception desk could now open every door in the building. The attacker exploits flaws in plugins or WordPress to elevate their privileges and take full control of your site.',
    params: []
  },
  'user_management_alert': {
    title: 'User account management',
    severity: 'high',
    description: 'Changes to user accounts: creation, deletion or role modification.',
    mitigation: 'Review changes, validate new users, audit permissions.',
    nonTechnicalDescription: 'Changes have been made to user accounts on your site: an account was created, deleted or modified. If nobody on your team did this, an attacker could be creating accounts to access your site, deleting legitimate accounts to lock you out, or changing permissions to grant themselves more control.',
    params: []
  },
  'elevated_default_role': {
    title: 'Elevated default role',
    severity: 'high',
    description: 'default_role ≠ subscriber.',
    mitigation: 'Restore subscriber, audit new accounts.',
    nonTechnicalDescription: 'Your site is configured to grant elevated permissions to anyone who registers. Normally, a new user should have the most basic role (subscriber). If the default role is "editor" or "administrator", anyone who signs up will have access to functions they should not, such as editing content or managing your site.',
    params: []
  },
  'user_registration_enabled': {
    title: 'User registration enabled',
    severity: 'medium',
    description: 'users_can_register = 1.',
    mitigation: 'Disable if not required, protect form with CAPTCHA/2FA.',
    nonTechnicalDescription: 'Anyone on the Internet can create an account on your site. If your site doesn\'t need visitors to register (for example, a corporate site or a blog without community), leaving it open lets attackers create accounts they can later use to probe vulnerabilities from inside.',
    params: []
  },
  'admin_user_exists': {
    title: '"admin" user exists',
    severity: 'low',
    description: 'Account with username admin.',
    mitigation: 'Rename the user, use a non-predictable alias.',
    nonTechnicalDescription: 'Your site has a user called "admin". This is the most predictable username in the world and the first one every automated attacker tries. It is like having a lock with a sticker that says "key is under the doormat". Renaming it to something else drastically reduces hacking attempts.',
    params: []
  },
  'plugin.installed_or_activated': {
    title: 'Plugin activated/installed',
    severity: 'medium',
    description: 'A plugin was activated or installed.',
    mitigation: 'Verify authorship, review permissions and compatibility.',
    nonTechnicalDescription: 'An extension (plugin) has been installed or activated on your site. Plugins are like apps that add functionality, but a malicious or shady plugin may contain hidden code that steals customer data, shows unwanted ads, redirects visitors to fraudulent sites or opens a back door for the attacker to return at will.',
    params: []
  },
  'plugin.deactivated_security': {
    title: 'Security plugin deactivated',
    severity: 'high',
    description: 'A plugin tagged as "security" was deactivated.',
    mitigation: 'Reactivate immediately, investigate reason and change logs.',
    nonTechnicalDescription: 'A plugin that protects your site against attacks has been turned off. This is exactly like someone disconnecting the alarm before breaking in. Attackers typically disable security tools as a first step so they can operate freely undetected. Your site is completely unprotected while that plugin stays off.',
    params: []
  },
  'plugin.vuln_match': {
    title: 'Known plugin vulnerability (CVE)',
    severity: 'critical',
    description: 'Installed version matches a high/critical CVE (requires external API).',
    mitigation: 'Update/mitigate, temporarily deactivate, apply vendor patch.',
    nonTechnicalDescription: 'One of the plugins you have installed has a serious security flaw that is publicly known (it has an assigned CVE identifier). This means instructions on how to exploit this flaw are published online. Attackers run automated scanners that look for sites with this vulnerable plugin and hack them en masse. It is like having a door with a factory defect that every thief knows about.',
    params: ['Minimum CVSS'],
    thresholds: { cvssThreshold: 7.0 }
  },
  'plugin_activated': {
    title: 'Plugin activated/installed',
    severity: 'medium',
    description: 'A plugin was activated or installed.',
    mitigation: 'Verify authorship, review permissions and compatibility.',
    nonTechnicalDescription: 'A plugin has been activated or installed. Verify that it comes from a trusted source and that someone authorized on your team installed it. Plugins of unknown origin may contain malicious code that infects your site.',
    params: []
  },
  'security_plugin_disabled': {
    title: 'Security plugin disabled',
    severity: 'high',
    description: 'A plugin tagged as "security" was deactivated.',
    mitigation: 'Reactivate immediately, investigate reason and change logs.',
    nonTechnicalDescription: 'A protection tool on your site has been turned off. If you didn\'t do it, an attacker may be disabling security as a prelude to a larger attack. Your site stays exposed until it is re-enabled.',
    params: []
  },
  'plugin_change_alert': {
    title: 'Plugin changes detected',
    severity: 'medium',
    description: 'Install, activate, deactivate or update of plugins.',
    mitigation: 'Verify the legitimacy of the change, inspect the plugin, take a backup.',
    nonTechnicalDescription: 'A change has occurred in your site\'s plugins (install new, activate, deactivate or update). Every change in plugins can affect the security and operation of your site. Confirm that someone authorized performed this change and that the plugin comes from a trusted source.',
    params: []
  },
  'plugin_cve': {
    title: 'Known plugin vulnerability (CVE)',
    severity: 'critical',
    description: 'Installed version matches a high/critical CVE (requires external API).',
    mitigation: 'Update/mitigate, temporarily deactivate, apply vendor patch.',
    nonTechnicalDescription: 'A plugin on your site has a serious security flaw documented publicly. Hackers have automated tools that scan millions of sites looking precisely for this flaw to exploit it. Updating the plugin closes this door. If no update is available, temporarily deactivate it.',
    params: ['Minimum CVSS'],
    thresholds: { cvssThreshold: 7.0 }
  },
  'plugin_outdated': {
    title: 'Outdated plugin',
    severity: 'medium',
    description: 'Plugin is not on its latest available version.',
    mitigation: 'Update to the latest version. Test in staging first. Take a backup first.',
    nonTechnicalDescription: 'One of the plugins on your site has a newer version available that you have not installed. Updates often include security fixes. Running old versions is like not patching a hole that the vendor already repaired: attackers know where the hole is and exploit it.',
    params: ['Current version', 'Available version', 'Version delta']
  },
  'theme_change_alert': {
    title: 'Theme changes detected',
    severity: 'medium',
    description: 'Installation, activation or update of themes.',
    mitigation: 'Verify the theme legitimacy, review theme files, take a backup.',
    nonTechnicalDescription: 'Your site\'s theme (visual design) has been changed, installed or updated. Themes can also contain executable code. A shady or "nulled" theme often includes hidden back doors that let the attacker access your site without you noticing.',
    params: []
  },
  'theme_cve': {
    title: 'Known theme vulnerability (CVE)',
    severity: 'high',
    description: 'Theme version matches a high/critical CVE (requires external API).',
    mitigation: 'Update/mitigate, secure child theme, patches.',
    nonTechnicalDescription: 'Your site\'s theme (design) has a public, documented security flaw. Attackers can use this flaw to inject malicious code, steal data or take over your site. Update the theme as soon as possible or switch to a secure one.',
    params: ['Minimum CVSS'],
    thresholds: { cvssThreshold: 7.0 }
  },
  'theme_changed': {
    title: 'Active theme changed',
    severity: 'medium',
    description: 'A different theme has been activated.',
    mitigation: 'Validate change, review templates and functions.',
    nonTechnicalDescription: 'Your site\'s visual theme has been swapped for a different one. If you didn\'t do it, an attacker could have installed a theme with built-in malicious code that lets them control your site or redirect visitors to fraudulent pages.',
    params: []
  },
  'theme_outdated': {
    title: 'Outdated theme',
    severity: 'medium',
    description: 'Theme is not on its latest available version.',
    mitigation: 'Update to the latest version. Take a backup and test on staging. Review child theme if applicable.',
    nonTechnicalDescription: 'Your site\'s theme is out of date. Like plugins, themes receive updates that fix security flaws. Leaving it outdated exposes your site to vulnerabilities that attackers already know and exploit automatically.',
    params: ['Current version', 'Available version', 'Version delta']
  },
  'core.update_available_critical': {
    title: 'Core security update available',
    severity: 'high',
    description: 'Core version has a pending critical patch.',
    mitigation: 'Update core, test on staging, take a backup first.',
    nonTechnicalDescription: 'An important security update is available for WordPress that you have not installed yet. Security updates fix flaws that attackers are actively exploiting on thousands of sites. Not updating is like leaving your house door open knowing there are thieves in the neighborhood.',
    params: []
  },
  'core_update_alert': {
    title: 'WordPress core update / downgrade',
    severity: 'high',
    description: 'Change in the WordPress core version.',
    mitigation: 'Verify the update is legitimate, take a backup, test on staging.',
    nonTechnicalDescription: 'The WordPress version of your site has changed. If it was an upgrade, it is usually a good thing. But if the version went down (downgrade) that is highly suspicious: an attacker may be rolling back to an old version with known security flaws so they can exploit them and hack your site.',
    params: []
  },
  'core_security_update': {
    title: 'Core security update available',
    severity: 'high',
    description: 'Core version has a pending critical patch.',
    mitigation: 'Update core, test on staging, take a backup first.',
    nonTechnicalDescription: 'Your WordPress version has known security flaws that were already fixed in a newer release. Attackers keep updated lists of which flaws affect which version and run mass attacks against sites that don\'t update. Updating closes these doors.',
    params: []
  },
  'file.editor_usage': {
    title: 'File editor usage',
    severity: 'medium',
    description: 'The plugin/theme editor was opened in the admin.',
    mitigation: 'Define DISALLOW_FILE_EDIT=true, use version control.',
    nonTechnicalDescription: 'Someone used WordPress\'s built-in code editor to directly modify your site\'s files from the browser. This is dangerous because an attacker who gains admin access can use this editor to insert malicious code (back doors, redirects to phishing sites, cryptominers, etc.) directly into your site\'s files.',
    params: []
  },
  'file.editor_enabled': {
    title: 'File editor enabled',
    severity: 'medium',
    description: 'DISALLOW_FILE_EDIT is disabled in production.',
    mitigation: 'Enable DISALLOW_FILE_EDIT in wp-config.php.',
    nonTechnicalDescription: 'WordPress\'s built-in code editor is turned on for your site. This lets any administrator modify source code directly from the browser. If an attacker gains admin access (for example, via brute force), the first thing they will do is use this editor to inject malicious code. Disabling it removes this attack vector.',
    params: []
  },
  'file_editor_used': {
    title: 'File editor usage',
    severity: 'medium',
    description: 'The plugin/theme editor was opened in the admin.',
    mitigation: 'Define DISALLOW_FILE_EDIT=true, use version control.',
    nonTechnicalDescription: 'Someone edited your site\'s code directly from the admin panel. If it was an attacker, they may have inserted code to steal form data, redirect visitors to fake sites, or create an invisible back door to return at any time.',
    params: []
  },
  'file_editor_alert': {
    title: 'File editor access/modification',
    severity: 'high',
    description: 'Use of the WordPress file editor to modify plugins or themes.',
    mitigation: 'Disable the editor with DISALLOW_FILE_EDIT, use FTP/SSH for changes.',
    nonTechnicalDescription: 'The WordPress code editor has been used to change plugin or theme files. An attacker who reaches this editor can insert code that steals passwords typed by your users, redirects customers to fraudulent sites, or installs malware that infects the devices of your visitors.',
    params: []
  },
  'file_security_alert': {
    title: 'PHP file upload detected',
    severity: 'critical',
    description: 'Attempt to upload PHP or other potentially dangerous files.',
    mitigation: 'Block the upload, review user permissions, scan existing files.',
    nonTechnicalDescription: 'Someone tried to upload an executable file (PHP) to your site, probably disguised as an image or document. PHP files are programs that run on your server. If an attacker manages to upload one, they can use it as a "remote control" to do anything on your site: dump your full database, install malware, send spam from your server or use your site as a launchpad to attack others.',
    params: []
  },
  'suspicious_upload': {
    title: 'Suspicious upload to uploads folder',
    severity: 'high',
    description: 'Attempt to upload .php or a file with inconsistent MIME (e.g. "GIF89a+PHP" signature).',
    mitigation: 'Block the upload, review accounts with upload capability, server-side rules.',
    nonTechnicalDescription: 'Someone tried to upload a dangerous file disguised as a normal image or document. The trick fools the system into thinking it is an image (GIF, JPG) when in fact it contains hidden executable code. If successful, the attacker gets a "back door" on your server to run any command remotely.',
    params: []
  },
  'core_integrity_breach': {
    title: 'Core integrity altered',
    severity: 'critical',
    description: 'Core hashes do not match the official checksums.',
    mitigation: 'Reinstall core, compare diffs, search for web shells.',
    nonTechnicalDescription: 'The core WordPress files have been modified without authorization. Each WordPress file has an official "fingerprint", and the ones on your site no longer match. This means someone altered the base code of your site, probably to insert a "web shell" (a hidden control panel that lets the attacker run any command on your server without needing a password).',
    params: []
  },
  'config.exposed_backup_files': {
    title: 'wp-config backups exposed',
    severity: 'critical',
    description: '200 response for wp-config.php.bak/.old/.zip.',
    mitigation: 'Delete/rename, block at the server level, review copies.',
    nonTechnicalDescription: 'Your site\'s configuration file (which contains database passwords, secret keys and other sensitive data) is publicly accessible on the Internet. Anyone can download it by typing the right URL. With this data, an attacker can access your whole database directly, read customer data, modify content and take full control of your site.',
    params: []
  },
  'option.siteurl_or_home_changed': {
    title: 'siteurl/home changed',
    severity: 'high',
    description: 'Modification of the site\'s base URLs.',
    mitigation: 'Confirm the change, review redirects and credentials.',
    nonTechnicalDescription: 'The main address of your site has been modified. An attacker can change this address to redirect all of your visitors to a fake site that imitates yours (phishing), stealing passwords and payment data from your customers without them noticing.',
    params: []
  },
  'siteurl_changed': {
    title: 'siteurl/home changed',
    severity: 'high',
    description: 'Modification of the site\'s base URLs.',
    mitigation: 'Confirm the change, review redirects and credentials.',
    nonTechnicalDescription: 'Your site\'s web address has been changed. If you didn\'t do it, an attacker could be redirecting your visitors to a fake site identical to yours to steal their personal data, passwords or payment information.',
    params: []
  },
  'restapi.sensitive_route_access': {
    title: 'Unauthenticated sensitive REST access',
    severity: 'medium',
    description: 'Anonymous request to routes like /wp/v2/users.',
    mitigation: 'Restrict routes, add authentication or strip fields.',
    nonTechnicalDescription: 'Someone is querying your site\'s "API" (an automated communication channel) to obtain internal information without needing to identify themselves. For example, they can fetch the full list of registered users, their names and other info. Attackers use this data to prepare targeted attacks: knowing usernames makes brute force attacks much more effective.',
    params: []
  },
  'rest_access_no_auth': {
    title: 'Unauthenticated sensitive REST access',
    severity: 'medium',
    description: 'Anonymous request to routes like /wp/v2/users.',
    mitigation: 'Restrict routes, add authentication or strip fields.',
    nonTechnicalDescription: 'Your site is revealing internal information (user lists, emails, etc.) to anyone who requests it, without any authentication. Attackers collect this information as reconnaissance before launching a targeted attack.',
    params: []
  },
  'suspicious_query': {
    title: 'Suspicious request detected',
    severity: 'high',
    description: 'Match against a suspicious-pattern detection rule.',
    mitigation: 'Review the request and logs; apply mitigation proportionate to the evidence.',
    nonTechnicalDescription: SUSPICIOUS_QUERY_COPY.en,
    params: []
  },
  'suspicious_query_alert': {
    title: 'Suspicious request detection',
    severity: 'high',
    description: 'Match against a suspicious-pattern detection rule.',
    mitigation: 'Review the request and logs; apply mitigation proportionate to the evidence.',
    nonTechnicalDescription: SUSPICIOUS_QUERY_COPY.en,
    params: []
  },
  'scanner_detected': {
    title: 'Security scanner detected',
    severity: 'medium',
    description: 'Detection of scanning tools analyzing the site.',
    mitigation: 'Block the scanner IP, hide the WordPress version, enable a WAF.',
    nonTechnicalDescription: 'Someone is using automated tools (like WPScan, Nikto or similar) to probe your site looking for weak spots. This is the "reconnaissance" phase of an attack: the attacker maps your site looking for vulnerable plugins, outdated versions, exposed files and any entry point. It\'s as if a thief were studying your house, trying doors and windows before attempting to break in.',
    params: []
  },
  'scanner_detected_alert': {
    title: 'Security scanner detection',
    severity: 'medium',
    description: 'Detection of scanning tools (WPScan, Nikto, etc.) analyzing the site.',
    mitigation: 'Block the scanner IP, hide the WordPress version, enable a WAF.',
    nonTechnicalDescription: 'Automated hacking tools are analyzing your site. These tools systematically test thousands of known vulnerabilities in minutes: they check your WordPress version, installed plugins, exposed sensitive files, whether the API is open, etc. The attacker uses this data to plan a precise attack. Blocking the scanner IP stops this reconnaissance.',
    params: []
  },
  'permission_change_alert': {
    title: 'File permissions changed',
    severity: 'medium',
    description: 'Change in file or directory permissions on the site.',
    mitigation: 'Review permissions, restore correct configuration.',
    nonTechnicalDescription: 'Access permissions on your site\'s files have been changed. Permissions control who can read, modify or execute each file. An attacker can change permissions to write into files that are normally protected (such as configuration), or to make executable files that should not be (such as images that actually contain malicious code).',
    params: []
  },
  'email_spike': {
    title: 'Outgoing email spike',
    severity: 'medium',
    description: '>N calls to wp_mail() within ≤10 min.',
    mitigation: 'Review queues/SMTP malware, rate-limit, correct SPF/DKIM.',
    nonTechnicalDescription: 'Your site is sending an unusually high number of emails in a short time. This may mean an attacker injected code into your site and is using it as a platform to send thousands of spam or phishing emails (fraudulent messages that imitate banks, shops, etc. to steal data). Besides being illegal, this can get your domain blacklisted and prevent your legitimate business emails from reaching customers.',
    params: ['Minimum emails', 'Time window (min)'],
    thresholds: { minEmails: 20, timeWindow: 10 }
  },
  'directory_listing': {
    title: 'Directory listing in uploads',
    severity: 'medium',
    description: 'Index of /wp-content/uploads/ is accessible.',
    mitigation: 'Add an empty index.php or Options -Indexes rules.',
    nonTechnicalDescription: 'Anyone can view a full listing of every file uploaded to your site (images, documents, PDFs, etc.) simply by visiting a specific URL. It is like leaving the warehouse door open with an inventory stuck to the wall. Attackers can find sensitive files, backups with private data or confidential documents that should not be public.',
    params: []
  },
  'app_password_created': {
    title: '"Application Password" credential created',
    severity: 'medium',
    description: 'An API password is generated for a user (WP Core).',
    mitigation: 'Validate need, rotate or revoke, enforce 2FA.',
    nonTechnicalDescription: 'A special application password has been generated that lets external programs connect to your site automatically without the normal login. If an attacker creates one, they have a permanent back door: they can access your site through the API even if you change the user\'s main password. It is like creating a secret master key that works even after changing the lock.',
    params: []
  },
  'generic_alert': {
    title: 'Generic alert',
    severity: 'medium',
    description: 'Security event detected by the plugin.',
    mitigation: 'Review the alert details and act accordingly.',
    nonTechnicalDescription: 'A security event was detected on your site that doesn\'t fit the usual categories. Review the technical details of this alert to understand what kind of activity was detected, which IP originated it and which part of your site was affected. If you don\'t recognize the activity, treat it as suspicious.',
    params: []
  },
  'system.auto_update_plugin': {
    title: 'Plugin updated automatically',
    severity: 'low',
    description: 'A WordPress plugin has been automatically updated by the system.',
    mitigation: 'Verify that the new version works correctly and doesn\'t introduce vulnerabilities.',
    nonTechnicalDescription: 'Your site automatically updated one of its plugins (add-ons). Automatic updates keep your site secure by installing security patches without manual intervention. Check that everything still works after the update.',
    params: []
  },
  'system.auto_update_theme': {
    title: 'Theme updated automatically',
    severity: 'low',
    description: 'A WordPress theme has been automatically updated by the system.',
    mitigation: 'Verify that the site\'s design and functionality have not been affected.',
    nonTechnicalDescription: 'Your site automatically updated its theme (design). Theme updates often include security fixes and compatibility improvements. Check that your site still looks right after the update.',
    params: []
  },
  'system.manual_update_plugin': {
    title: 'Plugin manually updated from SIEM',
    severity: 'low',
    description: 'A plugin has been updated remotely from the SIEM WordPress SIEM panel.',
    mitigation: 'Verify that the new version works correctly.',
    nonTechnicalDescription: 'You updated a plugin on your site directly from the SIEM WordPress security panel. The update was sent to the plugin and applied on your WordPress site remotely.',
    params: []
  },
  'system.manual_update_theme': {
    title: 'Theme manually updated from SIEM',
    severity: 'low',
    description: 'A theme has been updated remotely from the SIEM WordPress SIEM panel.',
    mitigation: 'Verify the site design has not been affected.',
    nonTechnicalDescription: 'You updated a theme on your site directly from the SIEM WordPress security panel. The update was sent to the plugin and applied on your WordPress site remotely.',
    params: []
  },
  'system.auto_update_state_changed': {
    title: 'Auto-update state changed',
    severity: 'info',
    description: 'An administrator changed the auto-update state from the WordPress panel.',
    mitigation: 'Verify the change was intentional and matches your organization\'s policy.',
    nonTechnicalDescription: 'An administrator on your site enabled or disabled automatic updates directly from the WordPress panel. The SIEM synchronized this change automatically.',
    params: []
  },
};

export const SEVERITY_LABELS_EN = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low'
};
