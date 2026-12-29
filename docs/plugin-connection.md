# Connecting a WordPress site

How to install the SIEM WordPress plugin, pair a site with the panel (assisted, manual or in bulk), reconnect it, and open its `wp-admin` from the panel.

- [Before you start](#before-you-start)
- [1. Install the plugin](#1-install-the-plugin)
- [2. Set the backend URL](#2-set-the-backend-url)
- [3. Pair the site](#3-pair-the-site)
- [Bulk pairing with WP-CLI](#bulk-pairing-with-wp-cli)
- [Reconnect a site](#reconnect-a-site)
- [Disconnect a site](#disconnect-a-site)
- [Delegated wp-admin access](#delegated-wp-admin-access)

## Before you start

- A running panel and backend. See [Self-hosting](self-hosting.md).
- WordPress 6.2 or newer and PHP 7.4 or newer on each site. WordPress Multisite is not supported.
- An administrator account on the WordPress site, or SSH access and WP-CLI for bulk pairing.
- The web server of the site must reach the backend over HTTPS, and the backend must reach the site's REST API (`/wp-json/siem-wordpress/v1/`). A site on a local domain (`.local`, `localhost`) can pair and send events, but a hosted backend cannot call it back.

## 1. Install the plugin

The plugin is distributed as a ZIP in the GitHub releases of the plugin repository.

1. Download `siem-wordpress.zip` from the [latest release](https://github.com/M4nuTCP/SIEM-Wordpress-Plugin/releases/latest).
2. Optionally check it against `siem-wordpress.zip.sha256`, published in the same release:

   ```bash
   sha256sum -c siem-wordpress.zip.sha256      # Linux
   shasum -a 256 -c siem-wordpress.zip.sha256  # macOS
   ```

3. In `wp-admin`, open **Plugins → Add New → Upload Plugin**, choose the ZIP, install it and activate it.

With WP-CLI:

```bash
wp plugin install ./siem-wordpress.zip --activate
```

## 2. Set the backend URL

The plugin has no default backend. Until you set one it makes no remote calls and shows the notice "Configure your backend URL". Set it before pairing, in one of these two places:

- **SIEM WordPress → Settings → Backend → Backend URL.** On a site that is not paired yet, the same card appears on the connection screen.
- In `wp-config.php`, which takes precedence and locks the field:

  ```php
  define('SIEMWP_BASE_URL', 'https://<project-ref>.supabase.co/functions/v1');
  ```

The same card has two more fields:

| Field | Constant | Needed for |
|---|---|---|
| **Panel origin** | `SIEMWP_PANEL_ORIGINS` (comma separated) | Assisted connection. It is the origin of your panel, for example `https://panel.company.example`. Without it the plugin rejects the assisted connection; manual and bulk pairing still work |
| **Rotation public key** | `SIEMWP_ROTATION_PUBLIC_KEY` | Automatic credential rotation. Without it the plugin rejects rotation orders. See [Self-hosting](self-hosting.md#credential-rotation-optional) |

The plugin's own [configuration guide](https://github.com/M4nuTCP/SIEM-Wordpress-Plugin/blob/main/docs/CONFIGURATION.md) lists every setting.

## 3. Pair the site

In the panel, open **Domain Management** and click **Add Domain**. The wizard has four steps:

1. **Configuration.** Enter the full WordPress URL, with `http://` or `https://` and the subdirectory if there is one (`https://shop.example/blog`). The panel warns you if the URL looks like a domain you already have, or if it is a local domain.
2. **Template** (only if your organization has templates). Pick one to apply its mitigation rules, hardening and IP lists to the new site.
3. **Connect.** Pair the site with one of the two methods below.
4. **Verification.** The panel checks the pairing every few seconds and moves here on its own. When you see **Successfully linked!**, click **Finish**.

If you cancel the wizard before the site is paired, the panel deletes the site it had just created.

### Assisted connection (recommended)

The panel sends a one-time linking token to `wp-admin`, and a WordPress administrator confirms the connection with their WordPress password. There is no Site ID or code to copy.

It needs the **Panel origin** saved in the plugin and HTTPS on the site. Plain HTTP is only accepted for local development hosts.

1. Sign in to the `wp-admin` of the site as an administrator, in the same browser. If you are not signed in when the token arrives, WordPress shows the login page and the token is lost; sign in and generate it again.
2. In the **Automatic connection** card of the panel, click **Connect automatically**. A new tab opens in `wp-admin` with the message "Your SIEM WordPress panel requests to connect this site", the name of your organization and the domain.
3. Check that both are yours, type your WordPress password and click **Connect now**.

How the token works:

- The panel sends it in the body of a `POST` to `wp-admin/admin.php?page=siem-wordpress`. It never travels in a URL.
- It is valid for 15 minutes and only for the site it was issued for. The backend stores its SHA-256 hash, not the token. If it expires, click **Generate again**.
- The plugin accepts it only from an allowed panel origin and only for a signed-in user who can manage options. It keeps the token for that user on the server; the page never contains it.
- Three wrong passwords discard the token.
- The number of tokens is limited to 20 per user and 10 per site every 15 minutes.

### Manual connection

Use it when the assisted connection is not available. Only organization administrators can see pairing codes.

1. In the **Manual connection** card, copy the **Site ID** and the **Pair Code**. **Copy all** copies them together with the backend URL. **Open the plugin settings** opens the plugin with both values filled in.
2. In `wp-admin`, open **SIEM WordPress**, check the **Site ID** and the **Pairing Code** (8 characters), and click **Connect to SIEM WordPress**. **Whitelist IP** is optional: that address will never be blocked automatically on this site.

If the screen says that the data folder is not writable, either fix its permissions or choose **Use database fallback**. Both are supported; see [Storage](plugin-reference.md#storage).

### After pairing

The plugin sends a first heartbeat and its inventory right away, and the panel sends back the mitigation rules, the whitelist and the hardening settings of the site. From then on the plugin sends a heartbeat every six hours and reports security events as they happen.

## Bulk pairing with WP-CLI

For many WordPress installations on the same server. In **Domain Management**, click **Bulk add**. The panel writes each command for you; you run it on the server over SSH and paste back the output.

The server needs `bash`, WP-CLI, `curl` or `wget`, and `sha256sum` or `shasum`.

1. **Detect.** A read-only command lists the `wp-config.php` files under `/home` and `/var/www`. If your sites are elsewhere, change the folders before you run it.
2. **Select.** Choose the installations to connect and, optionally, a template for all of them.
3. **Precheck.** A second read-only command checks each installation with `wp core is-installed`. Only the lines `[OK] Valid WordPress: <path>` continue.
4. **Install and pair.** Click **Generate key** and run the final command. It downloads the plugin release once and checks its SHA-256 (if the check fails, nothing is changed). Then, for each site, it installs and activates the plugin, sets the backend URL and pairs it. Each site prints `[OK]` or `[ERROR]`, and an error in one does not stop the others.

The panel shows the progress and lets you retry the sites that failed. Sites that were already connected count as skipped.

The temporary key starts with `siemwp_pair_`, is shown once, lasts 24 hours and is revoked when you leave the assistant. It is limited to the **number** of sites you selected, not to their names, so keep it private while it is alive.

### The WP-CLI command on its own

The plugin must be installed and its backend URL set:

```bash
wp siem-wordpress connect --pairing-key=<key>
```

| Flag | Effect |
|---|---|
| `--dry-run` | Runs the local checks only. It changes nothing and does not contact the backend |
| `--allow-db-fallback` | Uses the database when the data folder is not writable, instead of stopping |
| `--force` | Pairs again even if the plugin already holds a pairing |
| `--public-ip-whitelist=<ip>` | Adds an address that this site will never block automatically |

A site that is still active in the panel is not paired again, even with `--force`; the backend answers that it is already linked. Disconnect it first.

## Reconnect a site

A site shows as inactive or disconnected when:

- its heartbeats stop for longer than the timeout (26 hours by default) and the panel cannot verify the plugin either; see [Connection checks](organization-trust-and-connection-checks.md#connection-checks);
- the plugin was deactivated, or disconnected from its settings;
- its credentials are no longer valid.

Open the actions menu of the site and click **Reconnect**. The panel first asks the plugin to resume with the credentials it already has. There are three results:

| Result | What to do |
|---|---|
| Domain reactivated | Nothing. The plugin accepted the order |
| Reconnection pending | Wait for the next heartbeat and refresh the list |
| Manual reconnection required | The plugin cannot be reached or lost its credentials. The panel issues a new pairing code (administrators only) and sets the site back to pending. Pair it again with the [manual connection](#manual-connection) |

If the plugin still holds the old pairing, click **SIEM WordPress → Settings → Disconnect** before entering the new code.

If heartbeats keep failing, look at the [health warnings](plugin-reference.md#health-warnings) of the site.

## Disconnect a site

Use **Disconnect** in the actions menu of the site, or **Disconnect** in the plugin's settings. The panel keeps the domain, its history and its alerts. The plugin stops sending data and turns off hardening and IP blocks, but keeps its credentials so that the panel can reconnect it.

## Delegated wp-admin access

**Open wp-admin** signs you in to a connected site as one of its administrators, without knowing or sharing a WordPress password.

1. Click **Open wp-admin** on the site.
2. In **Log in as**, choose one of the administrators of the site. The list is read from the site at that moment.
3. Confirm your SIEM WordPress password and, if you use one, your two-factor code.

A new tab opens in `wp-admin`, signed in as that administrator.

Who can use it: the founder of the organization that owns the site and members with the `admin` role. The site must be active, use HTTPS and not be a Multisite.

What it guarantees:

- The link carries a random token that lasts 60 seconds and works once. The backend sends only its SHA-256 hash to the plugin, in a request signed over the method, route, time, a single-use nonce and the body.
- Confirming your identity is valid for 10 minutes; after that the panel asks again.
- The plugin checks that the chosen user is still an administrator when the link is opened. Opening a link twice fails and is reported to the panel.
- Issuing links is limited to 10 per user and 20 per site every 5 minutes. The plugin also limits how many times links can be opened.
- Every link issued and every use is recorded in the `security_audit_log` table, and each use also appears as an event of the site.

To turn it off for one site, use **Delegated wp-admin access** in the settings of the site in the panel. The owner of the WordPress site can also refuse it locally by setting the option `siemwp_delegated_login_enabled` to `0`, or with a filter that the panel cannot override:

```php
add_filter('siemwp_delegated_login_enabled', '__return_false');
```
