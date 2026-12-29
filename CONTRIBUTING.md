# Contributing

Thanks for helping. This repository is the panel and the backend. The WordPress plugin lives in [M4nuTCP/SIEM-Wordpress-Plugin](https://github.com/M4nuTCP/SIEM-Wordpress-Plugin).

**Found a vulnerability?** Do not open an issue. Report it privately, as explained in [SECURITY.md](SECURITY.md).

## Ground rules

- Open an issue before a large change, so we can agree on the approach.
- Keep pull requests small: one fix or one feature, with tests when the behaviour can be tested.
- **Do not change the plugin contract on one side only.** Routes, headers, query parameters, signatures and option names are listed in [docs/plugin-contract.md](docs/plugin-contract.md). A change there needs a matching pull request in the plugin repository.
- Never commit secrets, `.env` files, real customer data or real addresses. Use `*.example` domains and the documentation ranges `192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24` and `2001:db8::/32`.
- Put database changes in a new file in `supabase/migrations/`. Do not edit a migration that already exists.
- Write comments and documentation in plain English. Texts of the panel go in both `src/i18n/locales/en` and `src/i18n/locales/es`, with the same keys.

## Development setup

```bash
npm ci
npm run dev      # http://localhost:8080 (the demo at /demo needs no backend)
```

Before you open a pull request:

```bash
npm run lint
npm run build
npm test
```

### Edge Function tests

They need [Deno](https://deno.com):

```bash
deno test -A --no-check --no-lock --node-modules-dir=none \
  supabase/functions supabase/tests/*_test.ts tests/*_test.ts src/utils/*_test.ts
```

Without `--no-check`, Deno stops at type errors that do not affect the tests.

### SQL tests

They run on throwaway PostgreSQL containers in Docker and never touch another database. `npm test` skips `tests/autoAlertGroups.postgres.test.mjs`, which needs `psql` and a database called `siemwp_sql_test`:

```bash
docker run --rm -d --name siemwp-sql-test -p 127.0.0.1:55455:5432 \
  -e POSTGRES_PASSWORD=test -e POSTGRES_DB=siemwp_sql_test postgres:17-alpine
until docker exec siemwp-sql-test pg_isready -h 127.0.0.1 -U postgres; do sleep 1; done

SIEMWP_SQL_TEST=1 PGHOST=127.0.0.1 PGPORT=55455 PGUSER=postgres PGPASSWORD=test \
  node --test tests/autoAlertGroups.postgres.test.mjs

docker stop siemwp-sql-test
```

The tests of pairing and site limits create and delete their own container:

```bash
bash supabase/tests/run-redeem-pairing-tests.sh
```

To run the whole backend on your computer, see [Self-hosting](docs/self-hosting.md).

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Check that the commands above pass.
3. Explain what changes and why, and mention any effect on the plugin contract.

By contributing, you agree that your work is licensed under AGPL-3.0-only, the license of this repository.
