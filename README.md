<p align="center">
  <img src="public/logo.svg" alt="" width="84" height="84">
</p>

<h1 align="center">SIEM WordPress Core</h1>

<p align="center">
  The self-hosted panel that watches all your WordPress sites from one place.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-0f766e"></a>
  <img alt="React and Vite" src="https://img.shields.io/badge/panel-React%20%2B%20Vite-334155">
  <img alt="Supabase" src="https://img.shields.io/badge/backend-Supabase-334155">
</p>

<p align="center">
  <a href="https://github.com/M4nuTCP/SIEM-Wordpress-Plugin">Plugin</a> ·
  <a href="https://m4nutcp.github.io/SIEM-Wordpress-DOCS/">Documentation</a> ·
  <a href="docs/self-hosting.md">Self-hosting guide</a>
</p>

![Panel overview with the status of every site and its latest alerts](docs/screenshots/overview.webp)

## What it does

Each site runs the [SIEM WordPress plugin](https://github.com/M4nuTCP/SIEM-Wordpress-Plugin), which reports attacks and risky changes to this panel. From here you can:

- **See** every alert, grouped and sorted by severity, with e-mail notifications.
- **Block** IP addresses on one site or on all of them, by hand or with automatic rules.
- **Harden** sites remotely: login URL, XML-RPC, REST API, login limits and more.
- **Report** to your clients with PDF or HTML reports under your own logo.

| Alerts | Sites |
|---|---|
| ![Alert list](docs/screenshots/alerts.webp) | ![Site list](docs/screenshots/domains.webp) |
| **Blocked IPs** | **Reports** |
| ![Blocked IP addresses](docs/screenshots/blocked-ips.webp) | ![Report templates](docs/screenshots/reports.webp) |

## Try it in a minute

No account or database needed. The demo uses sample data.

```bash
git clone https://github.com/M4nuTCP/SIEM-Wordpress-Core.git
cd SIEM-Wordpress-Core
npm ci
npm run dev
```

Open <http://localhost:8080/demo>.

## Install it

**You need**

- Node.js 20 or later
- A [Supabase](https://supabase.com) project, in the cloud or on your own server
- Any static hosting with HTTPS for the panel
- One or more WordPress sites with the [plugin](https://github.com/M4nuTCP/SIEM-Wordpress-Plugin)

**Steps**

1. Create the database.

   ```bash
   npx supabase link --project-ref <your-ref>
   npx supabase db push
   ```

2. Set the secrets and deploy the functions.

   ```bash
   cp supabase/functions/.env.example supabase/functions/.env   # fill it in
   npx supabase secrets set --env-file supabase/functions/.env
   npx supabase functions deploy
   ```

3. Build the panel and upload `dist/` to your hosting.

   ```bash
   cp .env.example .env   # your Supabase URL and publishable key
   npm ci && npm run build
   ```

4. Add three Vault secrets, create your user and connect the first site. The [self-hosting guide](docs/self-hosting.md) covers this step by step.

## How it fits together

```mermaid
flowchart LR
    P["WordPress sites<br/>with the plugin"] <-- "alerts · blocks · settings" --> F["Supabase<br/>Edge Functions"]
    F <--> D[("PostgreSQL")]
    U["Panel<br/>(this repo)"] <--> F
    U <--> D
```

More in [architecture](docs/architecture.md) and the [plugin contract](docs/plugin-contract.md).

## Contributing and security

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Report vulnerabilities privately, as explained in [SECURITY.md](SECURITY.md).

## License

[AGPL-3.0](LICENSE). The plugin has its own license, GPL-2.0-or-later. Third-party code and data are credited in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

WordPress is a registered trademark of the WordPress Foundation. This project is not affiliated with it or endorsed by it.
