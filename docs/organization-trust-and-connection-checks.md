# Organization whitelist and connection checks

Two mechanisms that keep the panel and the sites in agreement: a list of trusted addresses shared by all the sites of an organization, and an active check that tells a broken site from a missed heartbeat.

## Organization whitelist

An administrator saves the list once, in **IP Management → Whitelist**, and every site of the organization inherits it.

- Up to 200 single IPv4 or IPv6 addresses. Networks are not accepted here; see [Blocking networks](cidr-blocks.md).
- Only organization administrators can change it. Saving uses a revision number, so an old browser tab cannot overwrite a newer list.
- Active sites receive the list when it is saved. New sites receive it when they pair. If a delivery fails, it is tried again with the next heartbeat or after a successful connection check.
- The plugin confirms the revision it has applied, and the panel shows a saved list and a confirmed list as different things.
- On each site, inherited entries are stored apart from the exceptions of that site. Removing an address from the organization list does not remove the same address from a site's own exceptions.

A trusted address has priority over automatic blocks, over blocks shared between sites and, when that option is on, over alerts.

A plugin that does not support inherited lists receives a copy of the entries when it pairs. Removing an address from the organization list later does not remove those copies; update the plugin or remove them on the site.

Code: table `organization_whitelist_policies` (`supabase/migrations/20260928100000_organization_whitelist.sql`), Edge Function `organization-whitelist`, plugin route `POST /organization-whitelist`.

## Connection checks

The plugin sends a heartbeat every six hours. When a site has been silent for longer than its timeout, the backend checks it from outside before raising an alert.

**Timeout.** 26 hours by default. It can be changed for the organization, or for one site with a value between 8 and 168 hours. The environment variable `HEARTBEAT_TIMEOUT_HOURS` changes the default of the installation.

**The check.** The job `check-heartbeat-timeouts` runs every five minutes and handles up to 20 due sites each time. It sends a signed, single-use challenge to the plugin (`POST /wp-json/siem-wordpress/v1/connection-health`, or `?rest_route=` when the site has no pretty permalinks). Only the plugin of that site can produce the right answer; a normal `200` page or a cached page proves nothing.

**If the plugin answers**, the site is healthy: open connection alerts are resolved, and a site that was inactive because of the timeout becomes active again.

**If it does not**, the backend makes a plain request to the site to find out what is wrong. After two failed checks at least five minutes apart, it creates one `heartbeat_lost` alert:

| Kind | Meaning | Severity |
|---|---|---|
| `plugin_signal_lost` | The website answers, but the plugin does not | Medium |
| `website_http_error` | The website answers with a 5xx error | High |
| `website_unreachable` | The website cannot be reached from the backend | High |
| `verification_unavailable` | The address cannot be checked safely, for example because it resolves to a private network | Medium |

The alert is created once per kind of failure, not on every check. It is also sent by e-mail if the organization enabled those notices and set recipients and an SMTP account; the same site is not notified again during the cooldown (24 hours by default).

**Limits of the check.** It is made from one place, so it is not an uptime service. A `403` or `404` counts as "the website answers". Redirects are not followed.

**Safety.** The backend only connects over HTTP or HTTPS on ports 80 and 443. It rejects private and special addresses and URLs with credentials, resolves the name once and connects to that address, verifies the TLS certificate, and limits the time and the size of each answer.

**Access.** `check-heartbeat-timeouts` accepts only the service role or the `x-cron-secret` header. It is scheduled by the migrations; see [Scheduled jobs](self-hosting.md#scheduled-jobs).

Code: `supabase/migrations/20260928110000_connection_verification.sql`, `supabase/functions/check-heartbeat-timeouts`, `supabase/functions/_shared/connection-probe.ts`. Tests: `node --test tests/connectionHealth.test.mjs`.
