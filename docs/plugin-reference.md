# Plugin reference

What the SIEM WordPress plugin shows and does on each site. To install and connect it, see [Connecting a site](plugin-connection.md).

The plugin adds the menu **SIEM WordPress** to `wp-admin`:

| Page | What it is for |
|---|---|
| [Dashboard](#dashboard) | Alert totals, delivery status and system status |
| [Alerts](#alerts) | The events detected on this site |
| [Mitigation](mitigation.md#in-the-plugin) | Blocked addresses, whitelist and rules |
| [Hardening](#hardening) | Extra protections that you switch on or off |
| [Synchronization](#synchronization) | The inventory sent to the panel |
| [Settings](#settings) | Connection, backend, language and disconnect |
| [Storage](#storage) | Where the block list is stored |

If the panel shows a warning for a site, go to [Health warnings](#health-warnings).

## Dashboard

- **Totals:** all alerts, those of the last 24 hours, and the number of each severity.
- **Alert Delivery Status:** how many alerts reached the panel and how many are pending or failed.
- **Alert Distribution (24h):** recent alerts by severity.

### System status

- **SIEM Connection**, with the Site ID, the pairing date and the last synchronization.
- **Heartbeat / WP-Cron.** The plugin sends a heartbeat every six hours with WP-Cron. If WP-Cron does not run, it uses the visits and the activity in `wp-admin` instead. When there is a problem, a **Setup guide** link appears here.
- **Detection modules** that are active.

## Settings

### Connection

Status, Site ID, pairing date, plugin version, and last and next inventory synchronization. **Test Connection** checks that the site can reach the backend; use it after moving the site or changing a firewall, a proxy or a certificate.

### Backend

| Field | Notes |
|---|---|
| **Backend URL** | `https://<project-ref>.supabase.co/functions/v1`. Until it is set, the plugin makes no remote calls |
| **Rotation public key** | Ed25519 public key in base64. If it is empty, credential rotation is rejected |
| **Panel origin** | Needed only for the assisted connection. If it is empty, that connection is rejected |

A value defined as a constant in `wp-config.php` wins over the field and locks it. See [Set the backend URL](plugin-connection.md#2-set-the-backend-url).

### Language

Spanish or English, for the plugin's own pages only.

### Disconnect

The site stops sending data, and hardening and IP blocks are switched off. The credentials are kept so that the panel can [reconnect the site](plugin-connection.md#reconnect-a-site).

## Alerts

Every event detected on the site, with its severity, details, time and whether it reached the panel. The [alert catalog](alert-catalog.md) explains each type.

- **Mark as Viewed**, **Mark All as Viewed** and **Clear All** only affect this local list.
- **Retry Send** and **Retry All Failed** send again the alerts that did not reach the panel. The list shows the number of attempts and the last error.

The plugin also retries on its own every hour, with up to five attempts for critical alerts and fewer for the rest, and at most 50 alerts in the queue. After five failures in a row it stops calling the backend for 15 minutes. These limits can be changed with constants; see the plugin's [configuration guide](https://github.com/M4nuTCP/SIEM-Wordpress-Plugin/blob/main/docs/CONFIGURATION.md#resilience).

### Quarantine

When someone uploads a file with malicious PHP code to `wp-content/uploads`, the plugin blocks the execution of PHP in that folder and checks that the block works. If the server ignores it, the plugin moves the file to `wp-content/uploads/siem-wordpress-quarantine/`.

From the alert, the panel can restore the file or delete it. In both cases the plugin first checks that the file is still the same. Deleting cannot be undone.

## Hardening

Eight independent protections. They can be changed here or from the panel. Switch them on one at a time and check the site after each one.

| Option | What it does | Before you enable it |
|---|---|---|
| **Disable XML-RPC** | Closes `xmlrpc.php` | Jetpack, ManageWP, MainWP and the WordPress mobile app use it |
| **Rename Login URL** | Moves the login page to an address you choose (`/siem-wordpress-login` by default). Visitors get a 404 at the old one | **Save the new address before you sign out** |
| **Restrict REST API** | Only signed-in users can use the REST API, except for a list of public routes | Test the checkout and anything that loads data dynamically |
| **Block User Enumeration** | Visitors cannot obtain user names with `?author=1` or author pages | It does nothing if the theme has an `author.php` template |
| **Protect Common Paths** | Blocks directory listings in `plugins`, `themes` and `uploads`, and PHP execution in `uploads` | The plugin warns you if the server does not apply the rules |
| **Hide WordPress Version** | Removes the version from the page and from asset addresses, and the emoji script that also reveals it | |
| **Hide Login User Enumeration** | Uses the same message for a wrong user and a wrong password | |
| **Login Attempt Limit** | After too many failures, an address cannot sign in for some minutes. You choose both numbers | Another plugin with the same function has priority |

A good order: login limits, user enumeration and version first; then common paths and XML-RPC; last, the login address and the REST API.

Details that matter:

- **Rename Login URL** without pretty permalinks works in a compatibility mode: the address is `/?siem-wordpress-login=<token>` and `wp-login.php` stays open.
- **Restrict REST API** keeps open the plugin's own routes, oEmbed, and the routes of common shops, forms, SEO, backup and page builder plugins. Add others with the `siemwp_public_rest_routes` filter. The REST index, which reveals the plugins in use, is closed.
- **Login Attempt Limit** stays inactive while Wordfence, Solid Security, Limit Login Attempts Reloaded, Sucuri, Loginizer or All-In-One Security is active.
- The plugin's own data and log folders are always protected, whatever you choose here.

## Synchronization

The plugin sends an inventory after every plugin, theme or core change, and once a day: installed plugins and themes with their versions and pending updates, WordPress and PHP versions, and the number of users and administrators.

This page shows the last and the next synchronization, the inventory, and whether the automatic updates of plugins and themes are on. Automatic updates can only be changed from the panel.

## Storage

The firewall needs its block list on every request, before WordPress finishes loading. The list can live in a file (`wp-content/uploads/siem-wordpress-data/firewall/blocks.php`) or in the WordPress database. Protection is the same in both cases.

| Mode | Internal value | Behaviour |
|---|---|---|
| **Disk** | `disk_required` | Uses the file. If the folder stops being writable, new blocks go to the database, the site reports [`storage_db_fallback`](#storage_db_fallback), and the plugin moves them back when it can |
| **Database** | `db_forced` | Always the database. It is a supported choice and gives no warning |
| **Auto** | `auto` | Tries the disk and uses the database if it fails, without a warning. The plugin asks you to choose one of the other two |

The pairing credentials are always in the database.

Buttons:

- **Re-probe disk permissions** checks the folder again. The result is otherwise remembered for five minutes.
- **Switch to disk mode** and **Switch to database fallback** change the mode and move the data. The first one is refused if the folder is not writable.
- **Try migrating data back to disk now** moves the blocks that were stored in the database.

## Health warnings

The plugin includes these codes in its heartbeat, and the panel shows them next to the site. The site stays protected and monitored. Each warning disappears with the first heartbeat after the problem is fixed.

### `wp_cron_external_cron_required`

`DISABLE_WP_CRON` is on and there has been no confirmed heartbeat in the last 12 hours, so nothing is running the scheduled tasks.

Add a system cron job that calls WordPress every five minutes, or run WP-Cron with WP-CLI:

```cron
*/5 * * * * curl -fsS 'https://shop.example/wp-cron.php?doing_wp_cron' >/dev/null
*/5 * * * * cd /var/www/shop && wp cron event run --due-now >/dev/null
```

One of the two lines is enough. WordPress explains it in [Hooking WP-Cron into the system task scheduler](https://developer.wordpress.org/plugins/cron/hooking-wp-cron-into-the-system-task-scheduler/).

### `wp_cron_missing_schedule`

The heartbeat task is not scheduled. The plugin schedules it again when it loads, so visit any page of `wp-admin`. If the warning stays, another plugin is removing scheduled tasks; check it with `wp cron event list`.

### `wp_cron_fallback_active`

WP-Cron is not running on time, and there has been no confirmed heartbeat in the last 12 hours. The plugin uses the visits to the site to send it, which depends on the site having traffic. Set up a system cron job as in [`wp_cron_external_cron_required`](#wp_cron_external_cron_required).

### `wp_cron_no_recent_success`

The plugin has been trying for more than 12 hours and the backend has never confirmed a heartbeat. Check, in this order:

1. The **Backend URL** in **Settings**, and the result of **Test Connection**.
2. That the server can open HTTPS connections to that address. Some hosts block outgoing traffic.
3. That WP-Cron runs.

### `wp_cron_stale_success`

The last confirmed heartbeat is more than 12 hours old. Follow the same three steps. If the silence reaches the timeout of the site (26 hours by default), the backend starts a [connection check](organization-trust-and-connection-checks.md#connection-checks).

### `storage_db_fallback`

The storage mode is **Disk**, but `wp-content/uploads/siem-wordpress-data` is not writable and the block list is in the database. Protection is active.

1. Make the folder writable for the user that runs PHP. Do not use `777`:

   ```bash
   sudo chown -R www-data:www-data wp-content/uploads/siem-wordpress-data
   sudo chmod -R u+rwX,go+rX wp-content/uploads/siem-wordpress-data
   ```

   Replace `www-data` with the PHP user of your server.
2. In **SIEM WordPress → Storage**, click **Re-probe disk permissions** and then **Try migrating data back to disk now**. If you do nothing, the plugin tries again with every heartbeat and once a day.

If your host does not allow writing there, click **Switch to database fallback**.

### `firewall_storage_cannot_create`

The plugin cannot create `wp-content/siem-wordpress-data/firewall`, the folder of the early firewall. Create it by hand, with the owner of the site, and with the same permissions as above:

```bash
mkdir -p wp-content/siem-wordpress-data/firewall wp-content/siem-wordpress-data/logs
```

This folder is not the one in `uploads`.

### `firewall_storage_not_writable`

`wp-content/siem-wordpress-data/firewall` exists but the plugin cannot write in it. It usually belongs to another user after a migration or a restore. Correct the owner and the permissions as in [`storage_db_fallback`](#storage_db_fallback). The plugin checks it again with every heartbeat.

### `log_storage_not_writable`

`wp-content/siem-wordpress-data/logs` cannot be created or written, so the plugin keeps no local log. Detection and blocking are not affected. Correct the owner and the permissions of that folder in the same way.

## Compatibility

Requirements: WordPress 6.2 or newer, PHP 7.4 or newer, a single-site installation, the REST API reachable from the backend, and WP-Cron or a system cron. WordPress Multisite is not supported.

The plugin is designed to work next to other plugins, among them Akismet, Advanced Custom Fields, Autoptimize, Classic Editor, Cloudflare, Contact Form 7, Elementor, Limit Login Attempts Reloaded, LiteSpeed Cache, Polylang, Query Monitor, Smush, UpdraftPlus, W3 Total Cache, WooCommerce, Wordfence, WP Mail SMTP, WPForms Lite, WPS Hide Login and Yoast SEO.

Some kinds of plugin need attention:

- **Cache and optimization.** Empty the cache after changing the hardening options. A page served from a full-page cache may not reach the PHP firewall.
- **Security and firewall.** Allow the REST routes under `/wp-json/siem-wordpress/v1/`, or the panel will not be able to send blocks and settings.
- **Login.** Use only one plugin to change the login address, and only one to limit attempts.
- **Backup and migration.** A cloned site carries the pairing of the original one. Disconnect the copy and pair it as a new site.
- **Proxies and CDN.** The plugin has to see the address of the visitor, not the address of the proxy. See [IP detection](mitigation.md#ip-detection).

To report a conflict, open an issue in the [plugin repository](https://github.com/M4nuTCP/SIEM-Wordpress-Plugin/issues) with the versions of WordPress, PHP and the plugins involved, the web server, the steps and the PHP error. Never include tokens, keys, cookies or customer data.
