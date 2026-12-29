# Mitigation

How addresses are blocked, who decides it, and how the panel and the plugin stay in step.

The panel holds the policy: rules, whitelist and manual blocks. Each plugin keeps a copy and applies it by itself, so a site stays protected if the backend is not available.

## Rules

A rule blocks an address when it causes too many alerts of one type. Each site has one rule per type, and each rule has:

- **Enabled** or disabled.
- **Threshold:** the number of alerts.
- **Minimum severity:** less severe alerts do not count.
- **Duration** of the block: 15 or 30 minutes, 1, 6 or 24 hours, 7 or 30 days, permanent, or a custom number of minutes.

Alerts are counted inside a window as long as the block duration (one hour for permanent blocks). The sentence at the end of each rule in the plugin shows the window in use.

| Rule | Reacts to |
|---|---|
| Brute Force Attacks | Failed logins from one address |
| Successful Login After Brute Force | A correct login after several failures |
| PHP File Upload | Uploads with malicious PHP code |
| Suspicious Queries | Requests with SQL injection, XSS, path traversal and similar patterns |
| Vulnerability Scanner | Known scanning tools. It also controls the [request-pattern protection](request-rules.md) |
| User Manipulation | Users created or changed |
| File Editor Usage | Use of the theme and plugin editor |

The last two react to normal work by administrators. Add the addresses of your administrators to the whitelist before you enable them.

You can edit the rules of one site in its settings, or the rules of many sites at once in the security settings, by hand or with a preset (Conservative, Recommended, Strict, Ecommerce, Technical Agency, Staging).

## Blocks

A block has an address or a network, a reason, a source and an expiry date.

- **Manual blocks**, from the panel or the plugin, accept IPv4, IPv6 and networks. See [Blocking networks](cidr-blocks.md).
- **Automatic blocks**, from the rules, are always for one address.
- **Auto-Block Propagation**, in the security settings, copies the automatic blocks of a site to the other sites you select. It is off by default.
- **Installation block list.** Platform administrators can add addresses to the table `siemwp_blacklist`. A site receives them only if its `siemwp_blacklist_settings` entry in `site_configurations` has `enabled` set to `true`.

A temporary block keeps its original expiry date when it is sent again; the clock does not restart.

The panel shows whether each block is **pending**, **applied** or **unconfirmed**. Saving a block is not proof that WordPress applied it; the plugin has to confirm it.

Unblocking removes that entry only. The visitor stays blocked if another entry covers the same address, and a rule can block it again.

### What the plugin never blocks

- Whitelisted addresses, even if a blocked network contains them.
- On a site behind Cloudflare, the addresses of Cloudflare and of the proxies you declared in [IP detection](#ip-detection), when an automatic rule fires. Blocking one of them would block every visitor.
- Any request that your own code allows through the `siemwp_should_block_ip` filter.

### Where it applies

The plugin blocks in PHP, before WordPress loads when the server allows it. Static files and cached pages that the server or a CDN delivers without PHP are not covered. For those, add the block to your server or WAF.

## Whitelist

A whitelisted address is never blocked on the site. There are two lists:

- **Site exceptions**, added in the settings of the site or during pairing.
- **Organization list**, in **IP Management → Whitelist**, inherited by every site. See [Organization whitelist](organization-trust-and-connection-checks.md#organization-whitelist).

`127.0.0.1` and `::1` are always included. The whitelist accepts single addresses, not networks.

It is changed only from the panel, so someone who gains access to one WordPress cannot whitelist their own address. When you whitelist an address that is blocked on the site, the panel removes that block.

When a request carries several possible client addresses (for example, through a proxy), the exemption applies only if all of them are whitelisted.

## Reputation

**IP Management → Global Reputation** lists the addresses that caused alerts on your sites, with the number of alerts, the sites affected and the types, so that you can block a repeat offender everywhere at once. It uses only the alerts of your organization. The list needs an [optional job](self-hosting.md#optional-ip-reputation).

## In the plugin

**SIEM WordPress → Mitigation** has four tabs:

| Tab | Contents |
|---|---|
| **Overview** | Number of blocked, automatically blocked and whitelisted addresses, active rules, status, last synchronization and [IP detection](#ip-detection) |
| **Blocked IPs** | The current blocks with reason, date, expiry and source. You can add a block, or remove one or several |
| **Whitelist** | The addresses in use and where each one comes from: this site or the organization. Read only, except for the switch below |
| **Mitigation Rules** | The rules received from the panel. Read only |

The source of a block can be **Auto** (a rule of this site), **Manual**, **SIEM** (the panel), **Sync** or **SIEM WordPress** (the installation block list).

**Suppress alerts for whitelisted IPs**, in the Whitelist tab, is on by default: activity from trusted addresses creates no alerts. Turn it off if you want to see it anyway.

### IP detection

Behind Cloudflare or a proxy, every connection seems to come from the proxy. The plugin has to find the real visitor, and it only trusts the forwarded address when the connection comes from a trusted proxy.

Set it in the panel, in the mitigation settings of the site:

- **Automatic** (recommended): uses the address sent by Cloudflare only when the request comes from Cloudflare.
- **Always Cloudflare**: does not wait for the detection.
- **Off**: uses the address of the connection.
- **Own proxies**: up to 32 addresses or networks of your load balancers or proxies.

The Overview tab shows the mode in use, whether Cloudflare was detected and **the address that the plugin sees for you**. If that is not your own address, correct this before you enable any rule.

## Synchronization

The panel sends every change to the site when you save it. Once a day, the plugin also asks for the full policy and corrects any difference. In the other direction, it reports each automatic block and unblock as it happens.

If a change does not reach the site, look at **Last Synchronization** in the Overview tab, use **Test Connection** in the plugin [settings](plugin-reference.md#settings), and check that nothing blocks `/wp-json/siem-wordpress/v1/`.

## Quarantined files

Files are handled apart from addresses. See [Quarantine](plugin-reference.md#quarantine).
