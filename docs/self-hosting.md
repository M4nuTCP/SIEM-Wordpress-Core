# Self-hosting

How to install the panel and the backend, connect the first site, and what the installation contacts on the internet.

- [Requirements](#requirements)
- [1. Database](#1-database)
- [2. Edge Functions](#2-edge-functions)
- [3. Vault secrets](#3-vault-secrets)
- [4. Panel](#4-panel)
- [5. Sign-in settings](#5-sign-in-settings)
- [6. First user and organization](#6-first-user-and-organization)
- [7. First site](#7-first-site)
- [Credential rotation (optional)](#credential-rotation-optional)
- [Scheduled jobs](#scheduled-jobs)
- [External services](#external-services)
- [Updating](#updating)

To look at the panel without installing a backend, run `npm run dev` and open `/demo`.

## Requirements

- Node.js 20 or later, with npm.
- A Supabase project, hosted or on your own servers. For local development, Docker is enough: `npx supabase start` creates one.
- Static hosting with HTTPS for the panel.

## 1. Database

```bash
npx supabase link --project-ref <project-ref>
npx supabase db push
```

The migrations create everything from an empty project: tables, access policies, functions, scheduled jobs and the three storage buckets:

| Bucket | Access | Contents |
|---|---|---|
| `reports` | Private, only through signed links | Saved reports |
| `avatars` | Public | Icons of the sites |
| `public-assets` | Public | Logos for the cover of the reports |

For local development, `npx supabase start` applies the migrations by itself and serves the functions with the values in `supabase/functions/.env`.

## 2. Edge Functions

```bash
cp supabase/functions/.env.example supabase/functions/.env
# fill it in, then:
npx supabase secrets set --env-file supabase/functions/.env
npx supabase functions deploy
```

| Variable | Purpose |
|---|---|
| `APP_URL` | Public address of the panel, used in the links of the e-mails |
| `CRON_SECRET` | Authenticates the scheduled jobs. Create it with `openssl rand -hex 32` |
| `PUSH_MITIGATION_INTERNAL_SECRET` | Authenticates the calls between the mitigation functions. Another random value |
| `SIEMWP_ADMIN_USERNAME`, `SIEMWP_ADMIN_PASSWORD` | Login of the `/admin` panel. Use a long password |
| `ADMIN_PANEL_TOKEN` | Signs the sessions of `/admin`. Another random value. Changing it closes every session |
| `SIEMWP_ROTATION_PRIVATE_KEY` | Optional. See [Credential rotation](#credential-rotation-optional) |
| `RESEND_API_KEY`, `MAIL_FROM` | Optional. Sends the e-mails for team accounts, and the operational notices, through Resend |
| `ADMIN_NOTIFY_EMAIL` | Optional. Mailbox for operational notices |
| `ALERT_RETENTION_DAYS` | Days that alerts are kept. 365 by default |
| `HEARTBEAT_TIMEOUT_HOURS` | Hours of silence before a site is checked. 26 by default |
| `SIEMWP_DISABLE_EXTERNAL_FAVICONS` | `1` reads the icon of each site only from the site itself. See [External services](#external-services) |
| `ALLOW_INSECURE_WP_HTTP_FALLBACK` | Allows plain HTTP to the sites. Local development only |

Reports and alert notifications do not use Resend. They go through the SMTP accounts that each organization adds in the panel.

## 3. Vault secrets

The database calls the Edge Functions for scheduled jobs and some triggers. It reads their address from Supabase Vault. Run this once in the SQL editor:

```sql
SELECT vault.create_secret('https://<project-ref>.supabase.co/functions/v1', 'siemwp_functions_url');
SELECT vault.create_secret('<same value as CRON_SECRET>', 'siemwp_cron_secret');
SELECT vault.create_secret('<publishable key>', 'siemwp_anon_key');
```

With the local stack, the address is `http://host.docker.internal:54321/functions/v1`. Until these secrets exist, the jobs log a warning and do nothing.

## 4. Panel

```bash
cp .env.example .env
npm ci
npm run build
```

| Variable | Purpose |
|---|---|
| `VITE_SUPABASE_URL` | Address of the Supabase project |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Publishable (anon) key of the project |
| `VITE_WORDPRESS_PLUGIN_URL` | Optional. Page where your users download the plugin. The GitHub releases by default |
| `VITE_SITE_PREVIEWS` | Optional. `true` shows a screenshot of each site. See [External services](#external-services) |

Upload `dist/` to your hosting. The panel is a single-page app, so the server must answer `index.html` for any path that is not a file. For nginx:

```nginx
location / {
    try_files $uri /index.html;
}
```

## 5. Sign-in settings

In the Supabase dashboard, under **Authentication**:

- **URL Configuration.** Set the **Site URL** to the address of the panel, the same as `APP_URL`, and add these redirect URLs:

  ```text
  https://<your-panel>/auth/confirm
  https://<your-panel>/reset-password
  https://<your-panel>/app
  ```

  They are used to confirm an account, to reset a password and to come back from Google. Without them, the links in the e-mails do not work.
- **E-mail.** Set up your own SMTP server. The one included in Supabase sends very few messages.
- **Google (optional).** The button **Continue with Google** needs two things: the Google provider turned on in Supabase, and `VITE_ENABLE_GOOGLE_LOGIN=true` when you build the panel.
- **Disposable e-mail addresses (optional).** To refuse them, open **Hooks**, add the hook **Before User Created** of type **Postgres**, and choose the schema `public` and the function `hook_block_disposable_email_signup`. The migrations already give it the permissions it needs. The list is in the table `blocked_email_domains`.

The local stack takes these settings from `supabase/config.toml`, which already has the addresses of `npm run dev`. Its e-mails do not leave your computer: read them at `http://localhost:54324`. To try the hook there, add this and restart the stack:

```toml
[auth.hook.before_user_created]
enabled = true
uri = "pg-functions://postgres/public/hook_block_disposable_email_signup"
```

## 6. First user and organization

1. Open `/register`, create your account and confirm the e-mail. Open the link in the same browser. The first account of an installation gets the administrator role.
2. Create your organization when the panel asks for it. Whoever creates an organization is its administrator.
3. Turn on two-factor authentication in the settings.

**Registration stays open.** Anyone who can open the panel can create an account and an organization of their own, although they never see yours. If the installation is only for your team, create the first accounts and then turn off **Allow new users to sign up**, in **Authentication → Sign In / Providers**. After that, add people from the panel, in **Settings → Users**.

Those accounts receive an e-mail to confirm their address. It goes through the SMTP server of Supabase, or through Resend if you set `RESEND_API_KEY`. If it does not arrive, confirm the account in the SQL editor:

```sql
UPDATE auth.users SET email_confirmed_at = now()
WHERE email = '<address>' AND email_confirmed_at IS NULL;
```

### Operator panel

The separate panel at `/admin` shows the state of the whole installation. Sign in with `SIEMWP_ADMIN_USERNAME` and `SIEMWP_ADMIN_PASSWORD`; the first time, it asks you to add an authenticator app.

The browser keeps this session in `localStorage` for up to 12 hours. Use `/admin` only on a computer you trust and sign out when you finish. To close every session at once, change `ADMIN_PANEL_TOKEN`.

> [!WARNING]
> `/admin` limits failed sign-ins by IP address, read from `cf-connecting-ip` or `x-real-ip`. Supabase sets them. If you host Supabase yourself, put a reverse proxy in front that overwrites both headers, or that limit can be avoided.

### Platform administrators

Most installations do not need them. If one of your users has to read or manage the installation-wide tables, such as the installation block list, add them by hand. The panel cannot give this role:

```sql
INSERT INTO public.platform_admins (user_id)
SELECT id FROM auth.users WHERE email = '<address>';
```

## 7. First site

1. Download `siem-wordpress.zip` from the [latest plugin release](https://github.com/M4nuTCP/SIEM-Wordpress-Plugin/releases/latest) and install it in WordPress.
2. Tell it where your backend is, in `wp-config.php` or in the settings of the plugin:

   ```php
   define('SIEMWP_BASE_URL', 'https://<project-ref>.supabase.co/functions/v1');
   ```

3. Pair it from the panel.

The details, and how to connect many sites at once, are in [Connecting a WordPress site](plugin-connection.md).

## Credential rotation (optional)

The backend can replace the credentials that each site received when it was paired, without anyone noticing. It does it once per site. Each order is signed with an Ed25519 key, and the plugin accepts it only if it knows the public half. Without a key, nothing rotates and the rest works the same.

```bash
openssl genpkey -algorithm ed25519 -out rotation.pem

# Private key, for the Edge Functions (SIEMWP_ROTATION_PRIVATE_KEY)
openssl pkey -in rotation.pem -outform DER | openssl base64 -A

# Public key, for the plugin (SIEMWP_ROTATION_PUBLIC_KEY)
openssl pkey -in rotation.pem -pubout -outform DER | tail -c 32 | openssl base64 -A
```

Save the private key as a secret and keep `rotation.pem` out of the repository and the servers. In each site, add the public key to `wp-config.php` or to the settings of the plugin:

```php
define('SIEMWP_ROTATION_PUBLIC_KEY', '<public key>');
```

On macOS, use the OpenSSL of Homebrew; the one included in the system may not support Ed25519.

## Scheduled jobs

The migrations create these `pg_cron` jobs. Times are in UTC.

| Job | When | What it does |
|---|---|---|
| `siemwp-check-heartbeat-timeouts` | Every 5 minutes | [Checks the sites](organization-trust-and-connection-checks.md#connection-checks) that stopped reporting |
| `siemwp-schedule-reports` | Every 15 minutes | Sends the reports that are due |
| `rotate-site-credentials` | Every 30 minutes | Rotates the credentials of a few sites, if there is a rotation key |
| `siemwp-auto-update-check` | Every day at 02:10 | Updates the plugins and themes of the sites with automatic updates turned on, up to 50 sites |
| `siemwp-cleanup-old-alerts` | Every day at 03:20 | Deletes the alerts older than `ALERT_RETENTION_DAYS` |
| `cleanup-cron-run-details` | Every day at 03:40 | Deletes the old log of `pg_cron` |

To change one, use `cron.alter_job()`. To remove it:

```sql
SELECT cron.unschedule('siemwp-schedule-reports');
```

### Optional: IP reputation

The list in **IP Management → Global Reputation** is filled by the function `batch-ip-reputation`, which is not scheduled by default. To use it:

```sql
SELECT cron.schedule(
  'siemwp-ip-reputation', '*/30 * * * *',
  $$SELECT public.siemwp_invoke_function('batch-ip-reputation', '{}'::jsonb, true, 60000)$$
);
```

It counts the alerts of your own sites, up to 500 in each run. It does not ask any external service.

## External services

There is no telemetry, and nothing is sent to the authors of this project. These are the services that the installation contacts.

**From the browser of the person who uses the panel**

| Service | What for | How to avoid it |
|---|---|---|
| Google Fonts | The Inter font, in the panel and in HTML reports | Serve the font yourself and change `index.html` and `supabase/functions/generate-report/index.ts` |
| `ps.w.org`, `i0.wp.com` | Icons of plugins and themes from WordPress.org | Change `src/components/siem/ComponentIcon.tsx` |
| `s0.wp.com` (mShots) | Screenshots of your sites. It sends their **domains** to Automattic | Off unless `VITE_SITE_PREVIEWS=true` |

**From the Edge Functions**

| Service | What for | How to avoid it |
|---|---|---|
| Google and DuckDuckGo | The icon of a site when it is added, or when you ask for it in its settings. It sends the **domain** of the site; if neither has the icon, it is read from the site itself | `SIEMWP_DISABLE_EXTERNAL_FAVICONS=1` |
| `api.wordpress.org` | Latest version of each plugin and theme. It sends only their names | |
| Your SMTP servers | Reports and notifications | Configured by each organization |
| Resend | E-mails for team accounts and operational notices | Off without `RESEND_API_KEY` |
| Your WordPress sites | Blocks, settings, updates and connection checks | |

The functions also download their libraries from `deno.land`, `esm.sh` and npm when they are deployed.

The plugin itself contacts only your backend and its own site. The updates it runs use the normal WordPress update system.

The panel also has a few links to other sites, such as VirusTotal or MITRE ATT&CK. They open only if you click them.

## Updating

Read the changes of the new version, make a copy of the database, and then:

```bash
git pull
npx supabase db push
npx supabase functions deploy
npm ci && npm run build
```

Upload the new `dist/`. Update the plugin on the sites when its release notes ask for it.
