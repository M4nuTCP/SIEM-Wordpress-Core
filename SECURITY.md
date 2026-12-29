# Security policy

## Reporting a vulnerability

Report security problems privately through GitHub: open the **Security** tab of this repository and choose **Report a vulnerability**. Do not open a public issue or pull request.

Tell us:

- The part affected: panel, Edge Function, migration or plugin contract.
- The steps to reproduce it.
- The impact you saw.

Use only your own installation and test data. Do not access data that is not yours.

This is a community project, so we answer as soon as we can, without a guaranteed time. We will confirm the report, work on a fix with you and, if you want, credit you in the advisory.

Fixes are made on the latest version only.

## Scope

In scope: the code in this repository (panel, Edge Functions and SQL migrations) and the contract with the WordPress plugin. Report problems in the plugin itself in [M4nuTCP/SIEM-Wordpress-Plugin](https://github.com/M4nuTCP/SIEM-Wordpress-Plugin).

Out of scope: the configuration of one deployment (exposed service-role keys, missing HTTPS, weak passwords) and problems that need access you were not given.

## Protecting your installation

- Keep these values secret: the service-role key, `CRON_SECRET`, `PUSH_MITIGATION_INTERNAL_SECRET`, `ADMIN_PANEL_TOKEN`, `SIEMWP_ADMIN_PASSWORD` and `SIEMWP_ROTATION_PRIVATE_KEY`.
- Serve the panel over HTTPS and leave `ALLOW_INSECURE_WP_HTTP_FALLBACK` off in production.
- Ask everyone in the organization to turn on two-factor authentication.
- Turn off new sign-ups if only your team uses the installation.
- Use `/admin` only on a computer you trust and sign out when you finish: the browser keeps its session in `localStorage` for up to 12 hours.
- Keep the panel, the Edge Functions and the plugin up to date.

The self-hosting guide lists the [external services](docs/self-hosting.md#external-services) that an installation contacts.
