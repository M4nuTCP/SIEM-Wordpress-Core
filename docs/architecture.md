# Architecture

SIEM WordPress Core is a central panel for teams that look after several WordPress sites. The system has two parts:

1. **Panel and backend (this repository).** A single-page app in React, Vite and shadcn/ui (`src/`), and a Supabase backend (`supabase/`): PostgreSQL with row level security, Edge Functions in Deno, and scheduled jobs with `pg_cron`.
2. **[WordPress plugin](https://github.com/M4nuTCP/SIEM-Wordpress-Plugin).** Installed on every site. It detects events, sends them to the backend and applies the blocks and settings it receives.

## Data flow

```mermaid
flowchart LR
    B["Panel<br/>in the browser"]
    subgraph SB["Supabase project"]
        A["Auth"]
        F["Edge Functions"]
        D[("PostgreSQL<br/>RLS, Vault")]
        C["pg_cron"]
        S[["Storage"]]
    end
    W["WordPress site<br/>with the plugin"]
    M["SMTP server"]

    B -- "sign in" --> A
    B -- "queries under RLS" --> D
    B -- "privileged operations" --> F
    C -- "scheduled jobs" --> F
    F <--> D
    F -- "reports" --> S
    F -- "notifications, reports" --> M
    W -- "alerts, heartbeat, inventory" --> F
    F -- "blocks, rules, settings, updates<br/>/wp-json/siem-wordpress/v1/" --> W
```

- **Plugin to backend.** The plugin sends events and heartbeats with its token and site identifier. Sensitive calls are also signed with HMAC.
- **Backend to plugin.** The backend calls the REST routes of the plugin to push blocks and settings, ask for a synchronization, run updates or check the connection. Credential rotation carries an additional Ed25519 signature.
- **Panel to backend.** The app reads and writes the database directly under row level security, and calls Edge Functions for everything that needs more privileges.

The exact headers, routes and signatures are in the [plugin contract](plugin-contract.md).

If the backend is not available, each site keeps applying its last copy of the blocks and rules.

## Pairing

A site can be paired from the panel with an assisted connection, by hand with a Site ID and a pairing code, or in bulk with WP-CLI. In all cases a short-lived, single-use code is exchanged for the permanent credentials of that site. See [Connect a site](plugin-connection.md).

## Organizations and access

All data belongs to an **organization**, and row level security limits each table to its members.

- **Joining.** A person asks to join with the SIEM ID of the organization and its join password. An administrator approves the request before they see anything. Administrators can also create accounts for the team.
- **Two-factor authentication.** For users who have it on, the database itself refuses a session that has not passed the second step.
- **`/admin`.** A separate panel for the operator of the installation, with its own user name and password (`SIEMWP_ADMIN_USERNAME`, `SIEMWP_ADMIN_PASSWORD`) and a mandatory authenticator app. It does not use the accounts of the organizations.
- **`platform_admins`.** Users in this table can also read or manage the installation-wide tables, such as the installation block list. It is empty by default and most installations do not need it.

## Alerts

Every event is stored in one common format, grouped with the similar ones, shown in the panel and, if a notification rule matches, sent by e-mail. See the [alert catalog](alert-catalog.md) and [Automatic alert groups](auto-alert-group-state.md).

## Mitigation

Rules, blocks and whitelists are kept in the database and copied to each site, which applies them on its own. This is the path of an alert and of a block:

```mermaid
flowchart TD
    E["The plugin detects an event"] --> A["Alert function<br/>generic-alert, brute-force-alert..."]
    A --> D[("Alert stored and grouped")]
    D --> N{"Notification rule matches?"}
    N -- yes --> M["E-mail over SMTP"]
    E --> R{"Mitigation rule reached<br/>in this site?"}
    R -- yes --> L["The plugin blocks the address"]
    P["Manual block<br/>in the panel"] --> X["push-mitigation"]
    X --> L
    L -- "confirmation" --> B[("Block recorded<br/>as applied")]
    B -. "propagation, if it is on" .-> O["Your other sites"]
```

See:

- [Mitigation](mitigation.md)
- [Blocking networks](cidr-blocks.md)
- [Automatic request-pattern protection](request-rules.md)
- [Organization whitelist and connection checks](organization-trust-and-connection-checks.md)

## Reports

Edge Functions build the reports in HTML and PDF, on demand or on a schedule. See [Reports and notifications](reports.md).

## Background jobs

`pg_cron` calls the Edge Functions through `public.siemwp_invoke_function()`. This function reads the address and the secrets of the installation from Supabase Vault each time, so the migrations contain nothing specific to one deployment. See [Scheduled jobs](self-hosting.md#scheduled-jobs).

## No plans or quotas

There are no plans or quotas: sites, users and saved reports are unlimited. The SQL functions `get_domain_quota`, `report_quota_limit` and `validate_membership_limits` always answer "unlimited".
