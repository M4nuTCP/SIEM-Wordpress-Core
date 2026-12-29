# Plugin contract

Everything that this repository and the [SIEM WordPress plugin](https://github.com/M4nuTCP/SIEM-Wordpress-Plugin) must spell in the same way. If you change one of these strings, change it on both sides in the same release.

## REST routes: the backend calls the plugin

Base: `https://<site>/wp-json/siem-wordpress/v1`, or `?rest_route=/siem-wordpress/v1/...` on sites without pretty permalinks.

| Route | Method | Called by | Purpose |
|---|---|---|---|
| `/receive-mitigation` | POST | `push-mitigation`, `unblock-ip`, `heartbeat`, `auto-update-check`, `disconnect-site`, `rotate-site-credentials` | Commands. See the list of actions below |
| `/on-demand-sync` | POST | `on-demand-sync` | Ask the site to send its current state |
| `/hardening-state` | GET | `sync-hardening` | Read the current hardening settings |
| `/connection-health` | POST | `_shared/connection-probe.ts` | Signed, single-use challenge. Read only |
| `/organization-whitelist` | POST | `_shared/organization-whitelist.ts` | Trusted addresses of the organization |
| `/request-rules` | POST | `request-rules` | Versioned request rules. The panel has no screen for them |
| `/delegated-admins` | GET | `delegated-login` | List the administrators that can be used for delegated login |
| `/delegated-login` | POST | `delegated-login` | Store the hash of a one-time login token |
| `/sso?token=<token>` | GET | The browser, with a URL built by `delegated-login` | Redeem the token and open `wp-admin` |

Values of `action` in `/receive-mitigation`:

- Blocks and rules: `push_block`, `push_unblock`, `push_rules`, `push_mitigation_rules`, `push_whitelist_add`, `push_whitelist_remove`, `push_full_config`
- Hardening and updates: `push_hardening`, `push_auto_update`, `push_trigger_update`
- Quarantine: `quarantine_restore_file`, `quarantine_delete_file`
- Connection: `remote_disconnect`, `remote_reactivate`, `rotate_credentials`

## Edge Functions: the plugin calls the backend

The plugin posts to `<SIEMWP_BASE_URL>/<function>`. Each name is a folder in `supabase/functions/`.

| Function | When |
|---|---|
| `pair-plugin`, `unpair-plugin` | Pairing and disconnecting |
| `heartbeat`, `connection-test`, `scan-site-info` | Heartbeat, manual test, inventory |
| `mitigation-config`, `mitigation-update` | Read the policy, report blocks and unblocks |
| `generic-alert`, `real-time-alerts`, `brute-force-alert`, `file-security-alert`, `file-editor-alert`, `plugin-change-alert`, `theme-change-alert`, `core-update-alert`, `manage-user`, `user-management-alert`, `permission-change-alert`, `suspicious-query-alert`, `scanner-detected-alert` | A security event. The [alert catalog](alert-catalog.md#where-each-event-goes) says which one uses each event |
| `delegated-login-callback` | A delegated login was used or refused |

## HTTP headers

| Header | Used in | Meaning |
|---|---|---|
| `x-siemwp-token` | Most calls, in both directions | Token of the site, compared in constant time |
| `x-site-id` | Both directions | UUID of the site |
| `x-signature` | Backend to plugin: `/connection-health`. Plugin to backend: `scan-site-info`, `real-time-alerts`, `mitigation-update`, `unpair-plugin` | Base64 HMAC-SHA256 of the raw body, with the site's `signing_secret` |
| `x-signature-v2`, `x-siemwp-timestamp`, `x-siemwp-nonce` | Delegated login, in both directions | Base64 HMAC-SHA256 of `METHOD\nroute\ntimestamp\nnonce\nsha256(body)`, with a time window and a single-use nonce |
| `x-plugin-version` | Plugin to backend: `scan-site-info`, `real-time-alerts` | Installed version of the plugin |

The plugin accepts `x-signature` on `/connection-health` only. Every other route needs the token.

## wp-admin pages that the panel or its e-mails open

| Page | Opened from |
|---|---|
| `admin.php?page=siem-wordpress` | Domain detail. It is also the target of the `POST` of the assisted connection |
| `admin.php?page=siem-wordpress&siemwp_site_id=<uuid>&siemwp_pair_code=<code>` | Manual connection, with both values filled in |
| `admin.php?page=siem-wordpress-mitigation&tab=mitigation&section=synchronization` | Mitigation settings |
| `admin.php?page=siem-wordpress-mitigation&action=block&ip=<ip>` | Brute-force alert |
| `plugin-install.php?tab=upload` | "Open Upload Plugin" in the wizard. The ZIP comes from the [GitHub releases](https://github.com/M4nuTCP/SIEM-Wordpress-Plugin/releases/latest) |

The other pages of the plugin are `siem-wordpress-alerts`, `siem-wordpress-hardening`, `siem-wordpress-sync`, `siem-wordpress-settings` and `siem-wordpress-storage`.

## Pairing

| Item | Value |
|---|---|
| Assisted connection, fields of the `POST` to wp-admin | `siemwp_link_handoff=1`, `linking_token=<token>` |
| Manual connection, query parameters | `siemwp_site_id`, `siemwp_pair_code` |
| Backend URL | Constant `SIEMWP_BASE_URL`, option `siemwp_base_url` |
| Allowed panel origins | Constant `SIEMWP_PANEL_ORIGINS`, option `siemwp_panel_origin`, filter `siemwp_panel_origins` |
| Rotation public key | Constant `SIEMWP_ROTATION_PUBLIC_KEY`, option `siemwp_rotation_public_key`. It is the pair of the `SIEMWP_ROTATION_PRIVATE_KEY` secret of the Edge Functions |
| Bulk pairing key | `siemwp_pair_` followed by at least 32 hexadecimal characters |
| WP-CLI | `wp siem-wordpress connect --pairing-key=<key> [--dry-run] [--allow-db-fallback] [--force] [--public-ip-whitelist=<ip>]` |
| Plugin slug, folder and ZIP | `siem-wordpress`, `siem-wordpress/`, `siem-wordpress.zip` and `siem-wordpress.zip.sha256` |

`pair-plugin` accepts three kinds of proof: `site_id` with `pair_code`, `linking_token`, or `bulk_pairing_key`.

## Signed messages

| Message | Signature |
|---|---|
| Rotation order: `siem-wordpress-rotate-v1`, rotation id, site id, new token, new signing secret and issue time, joined with `\n` | Ed25519, private key of the backend |
| Rotation answer: `siem-wordpress-rotate-ack-v1\|<rotation id>\|<site id>` | Base64 HMAC-SHA256 with the new signing secret, returned as `proof` |
| Connection check answer: `health-v1\|<site id>\|<nonce>\|active` | Hexadecimal HMAC-SHA256 with the signing secret |

The prefixes `siemwp-canonical-event-v1`, `siemwp-admin-session:`, `siemwp-admin-mfa-secret:` and `siemwp-admin-mfa-ticket:` are internal to the backend; the plugin never sees them.

## Values in the heartbeat

`health_warnings` is a list of codes. The plugin defines them in `includes/class-health-warnings.php` and the backend accepts only the ones it knows. Each code has a section in the [plugin reference](plugin-reference.md#health-warnings), and the panel links to it.

## Paths on the site

| Path | Contents |
|---|---|
| `wp-content/uploads/siem-wordpress-data/` | Firewall block list, when the plugin stores it on disk |
| `wp-content/siem-wordpress-data/firewall`, `wp-content/siem-wordpress-data/logs` | Runtime files of the early firewall, and logs |
| `wp-content/uploads/siem-wordpress-quarantine/` | Quarantined files |
| `/siem-wordpress-login` | Default address of the "Rename login URL" option (`rename_login_slug`) |

The bulk-pairing script creates the two data folders. The pairing credentials are always stored in the database.

## Checking it

- Plugin: `sh tests/run-ipv6-tests.sh` runs every PHP suite.
- Here: `npm test`, and `deno test -A --no-check --no-lock --node-modules-dir=none supabase/functions/_shared/credential-rotation_test.ts` for the signatures of the credential rotation.
