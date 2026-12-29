# Blocking networks (CIDR)

A manual block accepts one address or a whole network, in IPv4 or IPv6, from the panel and from the plugin.

## What is accepted

| You type | It is stored as |
|---|---|
| `203.0.113.7` | `203.0.113.7` |
| `192.0.2.129/24` | `192.0.2.0/24` (the host bits are cleared) |
| `203.0.113.7/32`, `2001:db8::1/128` | The single address |
| `::ffff:192.0.2.0/120` (IPv4-mapped) | `192.0.2.0/24` |
| `::192.0.2.1` (IPv4-compatible) | Stays IPv6 |
| `0.0.0.0/0`, `::/0` | The whole address family. Accepted, so check the network before you save it |

Rejected: ports, zones (`fe80::1%eth0`), abbreviated IPv4, repeated masks, and IPv4-mapped networks wider than `/96`.

## How it works

- **Whitelist and recovery routes win.** Whitelisted addresses keep access even when a blocked network contains them.
- **Unblocking removes only that entry.** Other addresses or networks that overlap it stay blocked, and a visitor stays blocked while any of them applies.
- **Only people create network blocks.** The detectors, the automatic mitigation, the IP reputation view and the whitelist work with single addresses.
- **The plugin must confirm it.** After saving a block, the plugin answers `applied: true` and `block_target_format: cidr-v1`. For a network, the backend requires that answer; without it the panel keeps the block as pending.

## Limits

Networks are enforced by the plugin's PHP firewall and by WordPress. Files that the web server or a CDN delivers without running PHP are not covered; block the network there too if you need it. While any network is blocked, the plugin does not write the optional Apache deny list, because Apache would apply it before the whitelist.

## Notes for contributors

- `src/utils/ipTarget.ts` (`normalizeIPTarget`) is shared by the panel and the Edge Functions. The plugin has the same rules in `includes/ip-target.php`. Change both together.
- The column `blocked_ips.ip_address` is an `inet`, and the migration `20260925220000_block_cidr_identity.sql` normalizes every write.
- Tests: `node --test tests/ipTarget.test.mjs tests/blockDuration.test.mjs`, the Deno tests in `tests/*_test.ts`, and `tests/sql/block-cidr.full-schema.sql`.
