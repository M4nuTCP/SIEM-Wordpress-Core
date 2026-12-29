# Alert catalog

What the plugin detects, how severe each event is, what can cause a false alarm and what to do.

An alert is a lead, not a verdict. The plugin sees the request inside WordPress, before the answer is known, so an alert does not prove that an attack worked or that it was blocked.

| Alert | Type sent by the plugin | Severity |
|---|---|---|
| [Brute force attack](#brute-force-attack) | `brute_force` | Low to critical |
| [Suspicious request](#suspicious-request) | `suspicious_query` | Low to critical |
| [Malicious PHP upload](#malicious-php-upload) | `php_file_uploaded` | Critical |
| [Security scanner](#security-scanner) | `scanner_detected` | Low to critical |
| [Repeated request pattern](#repeated-request-pattern) | `scanner_detected` | High |
| [User account change](#user-account-change) | `user_management` | Info or high |
| [Permission change](#permission-change) | `permission_elevated` | Medium to critical |
| [File editor](#file-editor) | `file_editor_used` | Low to critical |
| [Plugin change](#plugin-change) | `plugin_change` | Info to high |
| [Theme change](#theme-change) | `theme_change` | Low to high |
| [WordPress core update](#wordpress-core-update) | `core_updated` | Info or high |
| [Plugin and theme updates](#plugin-and-theme-updates) | `plugin_update`, `theme_update` and related | Info |
| [Alert flood](#alert-flood) | `system_panic`, `system_recovery` | Critical, info |
| [Site not reporting](#site-not-reporting) | `heartbeat_lost` (created by the backend) | Medium to critical |

The panel stores some of these types under a slightly different name, such as `brute_force_attack`. It treats them as the same type when it filters and when it applies rules.

## Brute force attack

Several failed logins from one address. MITRE ATT&CK: [T1110](https://attack.mitre.org/techniques/T1110/).

The third failure opens a 60-second window. When it ends, the plugin sends one alert with the total:

| Severity | Failures |
|---|---|
| Low | 3 to 5 |
| Medium | 6 to 20 |
| High | 21 to 40 |
| Critical | 41 or more, or a **correct login** during the window |

There is at most one alert every five minutes per address. The alert includes the user names that were tried and says whether the attack goes after one account, a few accounts or a list of common names.

**False alarms:** someone who forgot the password, an old password saved in an app, or many people behind the same office address.

**What to do**

1. If there was a correct login after the failures, treat the account as compromised: change its password, close its sessions and review what it did.
2. Block the address. See [Mitigation](mitigation.md).
3. Require two-factor authentication for administrators and remove accounts called `admin`.
4. Consider blocking XML-RPC in [Hardening](plugin-reference.md#hardening).

## Suspicious request

A request with a pattern of an attack. MITRE ATT&CK: [T1190](https://attack.mitre.org/techniques/T1190/).

| Severity | Pattern |
|---|---|
| Low | A template placeholder such as `${name}`, which is often harmless |
| Medium | Cross-site scripting (XSS). High with more than two matches |
| High | Path traversal, XXE or LDAP injection. The last two are critical with more than one match |
| Critical | SQL injection, code or command execution, or a flood of five or more attack requests in 30 seconds |

The plugin looks at the URL, the User-Agent, the Referer and the parameters that attacks use most, such as `s`, `q`, `id`, `file`, `path`, `url` or `cmd`. It reads the first 2,000 characters of each value. It does not inspect WP-Cron, WP-CLI, the REST API or `admin-ajax.php`, and it is not a replacement for a web application firewall.

**Reading the evidence**

- `evidence_level: pattern_only` with `detection_kind: ambiguous_template` means that the text matched a pattern, but nothing else suggests an attack.
- `outcome: unknown` means that the plugin does not know what the site answered.
- A 404 means "not found". It neither proves nor rules out an attack.

**False alarms:** searches that contain SQL words or code, page builders, translation tools and security tests that you ordered.

**What to do**

1. Look for more requests from the same address in the server log:

   ```bash
   grep "203.0.113.10" access.log | tail -100
   ```

2. Find out which plugin or theme handles that parameter, and whether it has a known vulnerability and an update.
3. If something changed on the site at that time, keep the logs before you clean anything.
4. Block the address if the requests continue.

## Malicious PHP upload

A file uploaded through WordPress that has a PHP extension (`php`, `php3` to `php8`, `phtml`, `phar`, `pht` or `phps`), contains PHP code **and** shows signs of being malicious. Always critical. MITRE ATT&CK: [T1505.003](https://attack.mitre.org/techniques/T1505/003/).

It covers the media library and the other WordPress upload functions. It does not see files that arrive by FTP, SSH or directly through a vulnerable script.

The plugin also acts by itself:

1. It records the path, the name and the hash of the file.
2. It forbids running PHP inside `wp-content/uploads`, and checks with a harmless test file that the server obeys.
3. If the server still runs PHP there, it moves the file to [quarantine](plugin-reference.md#quarantine).

From the alert in the panel you can restore a quarantined file or delete it for good. Before that, the plugin checks that the file is still the same one.

**False alarms:** a developer who uploads a script for a legitimate reason.

**What to do**

1. Do not restore the file until you have read it.
2. Find out which user or plugin uploaded it. If it was a user, change the password and close the sessions.
3. Look for more files of the same date:

   ```bash
   find wp-content/uploads -type f -name "*.php*" -mtime -7
   ```

4. Compare the installed code with the official one:

   ```bash
   wp core verify-checksums
   wp plugin verify-checksums --all
   ```

5. On servers without `.htaccess` support, such as nginx, forbid PHP in `uploads` in the server configuration.

## Security scanner

A tool that announces itself in the User-Agent. MITRE ATT&CK: [T1595](https://attack.mitre.org/techniques/T1595/).

| Severity | Tools |
|---|---|
| Low | Scripts and clients such as curl or wget, crawlers and reconnaissance tools |
| Medium | Directory and parameter finders, fuzzers, firewall detectors and port scanners |
| High | Vulnerability scanners such as WPScan, Nikto, Nessus, Acunetix, OpenVAS, Burp or ZAP, and XSS and password tools |
| Critical | Exploitation tools such as sqlmap, Havij, Metasploit or command-injection tools |

The severity goes up one level if the tool tries to log in or if the request has several suspicious signs. There is at most one alert every five minutes per address and tool. Known search engines, monitoring services and site-management services are ignored.

A scanner can hide its name, so the absence of alerts does not mean that nobody is scanning.

**False alarms:** your own monitoring, integrations written with curl, or a test that you ordered. Developers can declare their own tools with the filter `siemwp_is_legitimate_bot`.

**What to do:** check whether you or your provider ordered the scan, look for more serious alerts from the same address, and block it if it does not stop.

## Repeated request pattern

The same scanner request arrives many times, often from a different address each time, and the plugin starts to block that kind of request for a limited time. High severity. The conditions and limits are in [Automatic request-pattern protection](request-rules.md).

The alert travels with the same type as [Security scanner](#security-scanner).

## User account change

| Severity | Event |
|---|---|
| Info | A user is created or deleted |
| High | A new administrator, or a role that goes up or down |

MITRE ATT&CK: [T1136](https://attack.mitre.org/techniques/T1136/), [T1098](https://attack.mitre.org/techniques/T1098/).

**False alarms:** registrations, shops and membership plugins that create users, bulk imports and normal staff changes.

**What to do**

1. Ask who made the change. The alert says which user did it and from what address.
2. List the administrators and look for accounts you do not know:

   ```bash
   wp user list --role=administrator
   ```

3. If nobody recognises the change, remove the account, change the passwords of the other administrators and look for how it was created.

## Permission change

Changes that give or remove capabilities, which often go unnoticed. MITRE ATT&CK: [T1098](https://attack.mitre.org/techniques/T1098/).

| Severity | Event |
|---|---|
| Medium | A capability is removed or changed |
| High | A role is added, a capability is granted, or a Super Admin loses that status |
| Critical | A sensitive capability is granted, or a user becomes Super Admin |

**False alarms:** role editors, and plugins that add their own roles or capabilities when they are activated.

**What to do:** match the time of the change with the plugins activated and the users connected at that moment. If it was not intended, restore the role and review the account that made the change.

## File editor

Use of the theme or plugin editor in wp-admin. MITRE ATT&CK: [T1059](https://attack.mitre.org/techniques/T1059/).

| Severity | Event |
|---|---|
| Low | The editor is opened (at most one alert every 15 minutes per user and editor) or a text file is changed |
| Medium | An HTML, CSS, JavaScript or JSON file is changed |
| Critical | A PHP file is changed, or the new content includes suspicious code such as `eval(` or `base64_decode` |

**False alarms:** a developer making a quick change from wp-admin.

**What to do**

1. Confirm the change with the user named in the alert.
2. If it was not intended, restore the file from a copy or reinstall the plugin or theme, and change that user's password.
3. If nobody needs the editor, turn it off with `define('DISALLOW_FILE_EDIT', true);` in `wp-config.php`.

## Plugin change

| Severity | Event |
|---|---|
| Info | Installed |
| Low | Deactivated |
| Medium | Activated |
| High | Deleted |

MITRE ATT&CK: [T1505](https://attack.mitre.org/techniques/T1505/).

**False alarms:** normal maintenance.

**What to do:** confirm who made the change. Pay attention to a security plugin that is deactivated or deleted, and to a plugin nobody asked for. Check that the code matches the published version with `wp plugin verify-checksums <slug>`.

## Theme change

| Severity | Event |
|---|---|
| Low | Deactivated |
| Medium | Activated or deleted |
| High | Installed |

Switching themes sends two alerts: one for the theme that is activated and one for the theme that is deactivated.

MITRE ATT&CK: [T1505](https://attack.mitre.org/techniques/T1505/).

**False alarms:** redesigns and staging work.

**What to do:** confirm who made the change. For a theme that nobody recognises, switch back, delete it and look at how it arrived. Themes from unofficial "free premium" sites are a common source of malicious code.

## WordPress core update

| Severity | Event |
|---|---|
| Info | WordPress is updated |
| High | WordPress goes back to an earlier version |

**False alarms:** a downgrade made on purpose after an incompatible update.

**What to do:** if the downgrade was not intended, update again, run `wp core verify-checksums` and check who had access at that time. An older version can bring back known vulnerabilities.

## Plugin and theme updates

Informative events. They are sent only when an update really happens, and they are separate from the plugin and theme changes above.

| Type | Event |
|---|---|
| `plugin_update`, `theme_update`, `system_auto_update_*`, `system_manual_update_*` | A component was updated, automatically or by a person |
| `plugin_outdated_resolved`, `theme_outdated_resolved` | A component that was out of date is up to date again |
| `auto_update_state_changed` | Automatic updates were turned on or off for a component. MITRE ATT&CK: [T1562.001](https://attack.mitre.org/techniques/T1562/001/) |

The event says which component changed, from which version to which one, and whether it was automatic. It also refreshes the inventory of the site in the panel. The plugin does not report its own update.

**What to do:** nothing, usually. If the site breaks after an update, this is the list to look at first. To see what is out of date, run `wp plugin list --update=available`.

## Alert flood

`system_panic` (critical) says that the site is creating so many alerts per minute that the plugin has started to group them instead of sending each one. `system_recovery` (info) says that it is back to normal.

It normally means an attack in progress. Look at the alerts from just before it, and block the addresses that repeat the most.

## Site not reporting

`heartbeat_lost` is created by the backend when it stops hearing from a site. The conditions and severities are in [Connection checks](organization-trust-and-connection-checks.md#connection-checks).

## Where each event goes

The plugin sends each type to one Edge Function. All of them use the headers described in the [plugin contract](plugin-contract.md).

| Type | Edge Function |
|---|---|
| `brute_force` | `brute-force-alert` |
| `suspicious_query` | `suspicious-query-alert` |
| `scanner_detected` | `scanner-detected-alert` |
| `php_file_uploaded` | `file-security-alert` |
| `file_editor_used` | `file-editor-alert` |
| `user_management` | `manage-user` |
| `admin_created` | `user-management-alert` |
| `permission_elevated` | `permission-change-alert` |
| `plugin_change` | `plugin-change-alert` |
| `theme_change` | `theme-change-alert` |
| `core_updated` | `core-update-alert` |
| `plugin_update`, `theme_update`, `system_auto_update_*`, `system_manual_update_*`, `*_outdated_resolved`, `auto_update_state_changed`, `outdated_components` | `real-time-alerts` |
| `test_connection`, `system_panic`, `system_recovery` and any other type | `generic-alert` |
