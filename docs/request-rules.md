# Automatic request-pattern protection

Some scanners change IP address on every request, so blocking addresses does not stop them. For a few well-known patterns the plugin blocks the request itself, whatever address it comes from.

There is nothing to configure. The protection reuses the mitigation rule **Vulnerability Scanner** of the site: whether it is enabled, its minimum severity, its threshold, its counting window and its block duration. If that rule is disabled, or only acts on critical alerts, this protection is off.

## What it recognises

The plugin ships with a fixed catalog. It does not learn patterns from traffic. Today it has one:

| Pattern | Path | User-Agent | Methods |
|---|---|---|---|
| Git configuration scan | exactly `/.git/config` | contains `GitFinder/` | GET, HEAD |

All the conditions must match. A request that asks for `/.git/config` with another User-Agent does not count.

## What it does

1. Matching requests are counted per pattern and site, across all IP addresses.
2. When the count reaches the threshold inside the window, every matching request receives a `403`.
3. The site sends one high-severity alert when the protection starts, with `details.mitigation_kind` set to `automatic_request_pattern`. It does not send one alert per blocked request.
4. The protection ends at a fixed time, which later requests do not extend. After that, the count starts again. With a permanent duration it does not expire.

It never blocks the address for other requests, never creates network blocks and is not sent to other sites. Changing the rule restarts the count.

These requests are always let through: whitelisted addresses, signed-in users, WP-CLI, cron, the recovery routes, and anything that the `siemwp_should_block_ip` filter allows.

## Limits

- It covers only requests that WordPress processes. Static files, other PHP scripts and page caches that answer before WordPress need a rule in the web server or a WAF.
- If the counter cannot be saved, the request continues and the rest of the protection works as usual.

## Notes for contributors

- Catalog and counter: `includes/automatic-request-protection.php` and `includes/class-request-rules.php` in the plugin. The counter uses one option per pattern and a database lock, so its size does not depend on the traffic.
- The plugin also accepts versioned rules at `POST /wp-json/siem-wordpress/v1/request-rules`, sent by the Edge Function `request-rules`. The panel has no screen for them.
- Tests: `php tests/automatic-request-protection.php` and `php tests/request-rules.php` in the plugin, `node --test tests/requestRules.test.mjs` here.
