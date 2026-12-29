#!/usr/bin/env bash
#
# Ejecuta los tests de redeem_pairing y de la cuota de dominios contra un
# PostgreSQL LOCAL y desechable en Docker. NO toca ninguna base remota: crea un
# contenedor, carga una réplica mínima del esquema, aplica las migraciones
# REALES encima y borra el contenedor al terminar.
#
# Uso:
#   bash supabase/tests/run-redeem-pairing-tests.sh
#
# Requiere: docker (imagen postgres:17-alpine).

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONTAINER="siemwp-redeem-pairing-test"
PSQL="docker exec -i $CONTAINER psql -U postgres -d postgres -v ON_ERROR_STOP=1"
FAILURES=0

report() { # nombre, condición(0=ok)
  if [ "$2" -eq 0 ]; then
    echo "PASS  $1"
  else
    echo "FAIL  $1"
    FAILURES=$((FAILURES + 1))
  fi
}

cleanup() { docker rm -f "$CONTAINER" >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "== Levantando PostgreSQL local desechable =="
docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
docker run -d --name "$CONTAINER" -e POSTGRES_PASSWORD=postgres postgres:17-alpine >/dev/null

# Espera activa a que acepte conexiones (sin sleeps de shell).
# Over TCP: the temporary server of the image only listens on the socket.
for _ in $(seq 1 60); do
  if docker exec "$CONTAINER" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
  docker exec "$CONTAINER" sh -c 'sleep 1' >/dev/null 2>&1 || true
done
docker exec "$CONTAINER" pg_isready -h 127.0.0.1 -U postgres >/dev/null

echo "== Cargando esquema y migraciones REALES =="
$PSQL -q -f - < "$ROOT/supabase/tests/local_schema_fixture.sql"

MIGRATIONS="supabase/migrations/20260713150000_linking_tokens.sql
supabase/migrations/20260702230651_domain_quota_per_organization.sql
supabase/migrations/20260702145934_sites_denormalize_organization_id.sql
supabase/migrations/20260720120000_redeem_pairing_rpc.sql
supabase/migrations/20260721100000_redeem_pairing_hardening.sql
supabase/migrations/20260722100000_redeem_pairing_authoritative_quota.sql
supabase/migrations/20260703001305_approve_join_request_rpc.sql"

# WITHOUT_ACTIVATION_TRIGGER=1 omite la frontera de activación y la de membresía;
# WITHOUT_MEMBERSHIP_TRIGGER=1 omite sólo la de membresía. Con cualquiera de las
# dos se ESPERA que fallen las suites que dependen de ellas: así se comprueba que
# los tests detectan su ausencia.
if [ "${WITHOUT_ACTIVATION_TRIGGER:-0}" = "1" ]; then
  echo "   !! Sin las fronteras de activación y de membresía: se ESPERA que sus suites fallen"
else
  MIGRATIONS="$MIGRATIONS
supabase/migrations/20260726120000_domain_quota_authoritative_boundary.sql"
  if [ "${WITHOUT_MEMBERSHIP_TRIGGER:-0}" = "1" ]; then
    echo "   !! Sin la frontera de membresía: se ESPERA que la suite de membresía falle"
  else
    MIGRATIONS="$MIGRATIONS
supabase/migrations/20260727100000_domain_quota_membership_boundary.sql"
  fi
fi

for migration in $MIGRATIONS
do
  echo "   -> $migration"
  $PSQL -q -f - < "$ROOT/$migration"
done

# A partir de aquí cada comprobación se reporta sola: con `set -e` el banco se
# detendría en el PRIMER grep sin resultado y un fallo ocultaría a los demás.
set +e

echo ""
echo "== Escenarios de una sola sesión: revocación y cuota =="
if $PSQL -q -f - < "$ROOT/supabase/tests/redeem_pairing_quota_and_revocation_test.sql" 2>&1 | sed 's/^psql:.*NOTICE:  //'; then
  report "suite de revocación y cuota" 0
else
  report "suite de revocación y cuota" 1
fi

echo ""
echo "== Escenarios de una sola sesión: escritores no cooperantes =="
if $PSQL -q -f - < "$ROOT/supabase/tests/domain_quota_activation_test.sql" 2>&1 | sed 's/^psql:.*NOTICE:  //'; then
  report "suite de activación" 0
else
  report "suite de activación" 1
fi

echo ""
echo "== Escenarios de una sola sesión: entrar en una organización =="
if $PSQL -q -f - < "$ROOT/supabase/tests/domain_quota_membership_test.sql" 2>&1 | sed 's/^psql:.*NOTICE:  //'; then
  report "suite de membresía" 0
else
  report "suite de membresía" 1
fi

# ─────────────────────────── Escenarios concurrentes ───────────────────────────
# El escalonado entre sesiones se hace con pg_sleep DENTRO de SQL, no con sleeps
# de shell, para que el orden sea determinista.

echo ""
echo "== C1: dos sesiones compiten por el ÚLTIMO slot de la cuota =="
$PSQL -q <<'SQL'
CREATE TABLE IF NOT EXISTS test_ctx (key text PRIMARY KEY, val text);
DO $$
DECLARE v_org uuid; v_user uuid; v_tier uuid; v_s1 uuid; v_s2 uuid;
BEGIN
    INSERT INTO public.organizations DEFAULT VALUES RETURNING id INTO v_org;
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_user;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_user, v_org);
    INSERT INTO public.user_roles(user_id, role) VALUES (v_user, 'admin');
    INSERT INTO public.membership_tiers(tier_name) VALUES ('C1') RETURNING id INTO v_tier;
    INSERT INTO public.user_subscriptions(user_id, max_domains, membership_tier_id) VALUES (v_user, 1, v_tier);
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_user, 'c1a', 'c1a.test', 'k1', 'pending') RETURNING id INTO v_s1;
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_user, 'c1b', 'c1b.test', 'k2', 'pending') RETURNING id INTO v_s2;
    INSERT INTO public.linking_tokens(site_id, organization_id, issued_by, token_hash, status, expires_at)
        VALUES (v_s1, v_org, v_user, 'c1-a', 'issued', now() + interval '15 min'),
               (v_s2, v_org, v_user, 'c1-b', 'issued', now() + interval '15 min');
    INSERT INTO test_ctx VALUES ('c1_user', v_user::text), ('c1_s1', v_s1::text), ('c1_s2', v_s2::text)
        ON CONFLICT (key) DO UPDATE SET val = EXCLUDED.val;
END
$$;
SQL

C1_A=$(mktemp); C1_B=$(mktemp)
(
  $PSQL -t -A <<'SQL' > "$C1_A" 2>&1
BEGIN;
SELECT public.redeem_pairing((SELECT val::uuid FROM test_ctx WHERE key='c1_s1'),
    'linking', 'c1-a', '1.4.0', '6.5', '8.3', NULL, NULL, 600)->>'status';
SELECT pg_sleep(3);
COMMIT;
SQL
) &
(
  $PSQL -t -A <<'SQL' > "$C1_B" 2>&1
SELECT pg_sleep(1);
BEGIN;
SELECT public.redeem_pairing((SELECT val::uuid FROM test_ctx WHERE key='c1_s2'),
    'linking', 'c1-b', '1.4.0', '6.5', '8.3', NULL, NULL, 600)->>'status';
COMMIT;
SQL
) &
wait

grep -q '^ok$' "$C1_A"; report "C1a la primera sesión activa el dominio" $?
grep -q '^quota_exceeded$' "$C1_B"; report "C1b la segunda recibe quota_exceeded" $?
ACTIVE=$($PSQL -t -A -c "SELECT count(*) FROM public.sites WHERE user_id = (SELECT val::uuid FROM test_ctx WHERE key='c1_user') AND status='active';")
[ "$ACTIVE" = "1" ]; report "C1c queda exactamente 1 dominio activo (leído: $ACTIVE)" $?
rm -f "$C1_A" "$C1_B"

echo ""
echo "== C2: dos canjes CONCURRENTES del mismo token =="
$PSQL -q <<'SQL'
DO $$
DECLARE v_org uuid; v_user uuid; v_tier uuid; v_s uuid;
BEGIN
    INSERT INTO public.organizations DEFAULT VALUES RETURNING id INTO v_org;
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_user;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_user, v_org);
    INSERT INTO public.user_roles(user_id, role) VALUES (v_user, 'admin');
    INSERT INTO public.membership_tiers(tier_name) VALUES ('C2') RETURNING id INTO v_tier;
    INSERT INTO public.user_subscriptions(user_id, max_domains, membership_tier_id) VALUES (v_user, 5, v_tier);
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_user, 'c2', 'c2.test', 'k3', 'pending') RETURNING id INTO v_s;
    INSERT INTO public.linking_tokens(site_id, organization_id, issued_by, token_hash, status, expires_at)
        VALUES (v_s, v_org, v_user, 'c2-tok', 'issued', now() + interval '15 min');
    INSERT INTO test_ctx VALUES ('c2_s', v_s::text) ON CONFLICT (key) DO UPDATE SET val = EXCLUDED.val;
END
$$;
SQL

C2_A=$(mktemp); C2_B=$(mktemp)
(
  $PSQL -t -A <<'SQL' > "$C2_A" 2>&1
BEGIN;
SELECT public.redeem_pairing((SELECT val::uuid FROM test_ctx WHERE key='c2_s'),
    'linking', 'c2-tok', '1.4.0', '6.5', '8.3', NULL, NULL, 600)->>'token';
SELECT pg_sleep(3);
COMMIT;
SQL
) &
(
  $PSQL -t -A <<'SQL' > "$C2_B" 2>&1
SELECT pg_sleep(1);
BEGIN;
SELECT public.redeem_pairing((SELECT val::uuid FROM test_ctx WHERE key='c2_s'),
    'linking', 'c2-tok', '1.4.0', '6.5', '8.3', NULL, NULL, 600)->>'token';
COMMIT;
SQL
) &
wait

TOK_A=$(grep -v '^$' "$C2_A" | grep -v '^BEGIN$' | grep -v '^COMMIT$' | head -1)
TOK_B=$(grep -v '^$' "$C2_B" | grep -v '^BEGIN$' | grep -v '^COMMIT$' | grep -v '^$' | tail -1)
[ -n "$TOK_A" ] && [ "$TOK_A" = "$TOK_B" ]; report "C2a ambas sesiones obtienen la MISMA credencial" $?
CREDS=$($PSQL -t -A -c "SELECT count(*) FROM public.site_tokens WHERE site_id = (SELECT val::uuid FROM test_ctx WHERE key='c2_s');")
[ "$CREDS" = "1" ]; report "C2b sólo existe 1 credencial para el site (leído: $CREDS)" $?
REDEEMED=$($PSQL -t -A -c "SELECT count(*) FROM public.linking_tokens WHERE token_hash='c2-tok' AND status='redeemed';")
[ "$REDEEMED" = "1" ]; report "C2c el token queda consumido exactamente una vez" $?
rm -f "$C2_A" "$C2_B"

echo ""
echo "== C3: el límite cambia mientras una sesión espera el lock =="
$PSQL -q <<'SQL'
DO $$
DECLARE v_org uuid; v_user uuid; v_tier uuid; v_s uuid;
BEGIN
    INSERT INTO public.organizations DEFAULT VALUES RETURNING id INTO v_org;
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_user;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_user, v_org);
    INSERT INTO public.user_roles(user_id, role) VALUES (v_user, 'admin');
    INSERT INTO public.membership_tiers(tier_name) VALUES ('C3') RETURNING id INTO v_tier;
    -- Límite inicial 5: si la RPC usara el snapshot previo al lock, activaría.
    INSERT INTO public.user_subscriptions(user_id, max_domains, membership_tier_id) VALUES (v_user, 5, v_tier);
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_user, 'c3act', 'c3act.test', 'k4', 'active');
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_user, 'c3', 'c3.test', 'k5', 'pending') RETURNING id INTO v_s;
    INSERT INTO public.linking_tokens(site_id, organization_id, issued_by, token_hash, status, expires_at)
        VALUES (v_s, v_org, v_user, 'c3-tok', 'issued', now() + interval '15 min');
    INSERT INTO test_ctx VALUES ('c3_s', v_s::text), ('c3_user', v_user::text), ('c3_org', v_org::text)
        ON CONFLICT (key) DO UPDATE SET val = EXCLUDED.val;
END
$$;
SQL

C3_A=$(mktemp); C3_B=$(mktemp)
(
  # Sesión A = quien cambia el límite: un UPDATE de user_subscriptions y nada más.
  # NO toma ningún advisory lock: si el canje viera el límite viejo, activaría.
  # Quien serializa es el FOR SHARE que toma la propia comprobación de cuota sobre
  # la fila de la suscripción.
  $PSQL -t -A <<'SQL' > "$C3_A" 2>&1
BEGIN;
UPDATE public.user_subscriptions SET max_domains = 1 WHERE user_id = (SELECT val::uuid FROM test_ctx WHERE key='c3_user');
SELECT pg_sleep(2);
COMMIT;
SQL
) &
(
  $PSQL -t -A <<'SQL' > "$C3_B" 2>&1
SELECT pg_sleep(1);
BEGIN;
SELECT public.redeem_pairing((SELECT val::uuid FROM test_ctx WHERE key='c3_s'),
    'linking', 'c3-tok', '1.4.0', '6.5', '8.3', NULL, NULL, 600)->>'status';
COMMIT;
SQL
) &
wait

grep -q '^quota_exceeded$' "$C3_B"; report "C3a la RPC usa el límite POSTERIOR sin que el otro escritor coopere" $?
STATUS=$($PSQL -t -A -c "SELECT status FROM public.sites WHERE id = (SELECT val::uuid FROM test_ctx WHERE key='c3_s');")
[ "$STATUS" = "pending" ]; report "C3b el site no se activa (leído: $STATUS)" $?
rm -f "$C3_A" "$C3_B"

echo ""
echo "== C4: canje y desconexión concurrentes (deadlock) =="
$PSQL -q <<'SQL'
DO $$
DECLARE v_org uuid; v_user uuid; v_tier uuid; v_s uuid;
BEGIN
    INSERT INTO public.organizations DEFAULT VALUES RETURNING id INTO v_org;
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_user;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_user, v_org);
    INSERT INTO public.user_roles(user_id, role) VALUES (v_user, 'admin');
    INSERT INTO public.membership_tiers(tier_name) VALUES ('C4') RETURNING id INTO v_tier;
    INSERT INTO public.user_subscriptions(user_id, max_domains, membership_tier_id) VALUES (v_user, 9, v_tier);
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_user, 'c4', 'c4.test', 'k6', 'pending') RETURNING id INTO v_s;
    INSERT INTO public.linking_tokens(site_id, organization_id, issued_by, token_hash, status, expires_at)
        VALUES (v_s, v_org, v_user, 'c4-tok', 'issued', now() + interval '15 min');
    INSERT INTO test_ctx VALUES ('c4_s', v_s::text) ON CONFLICT (key) DO UPDATE SET val = EXCLUDED.val;
END
$$;
SQL

C4_A=$(mktemp); C4_B=$(mktemp)
(
  $PSQL -t -A <<'SQL' > "$C4_A" 2>&1
BEGIN;
SELECT public.redeem_pairing((SELECT val::uuid FROM test_ctx WHERE key='c4_s'),
    'linking', 'c4-tok', '1.4.0', '6.5', '8.3', NULL, NULL, 600)->>'status';
SELECT pg_sleep(2);
COMMIT;
SQL
) &
(
  $PSQL -t -A <<'SQL' > "$C4_B" 2>&1
SELECT pg_sleep(1);
BEGIN;
UPDATE public.sites SET status='inactive', unpaired_at=now(), unpair_reason='manual'
 WHERE id = (SELECT val::uuid FROM test_ctx WHERE key='c4_s');
COMMIT;
SQL
) &
wait

! grep -qi 'deadlock' "$C4_A" "$C4_B"; report "C4a no hay deadlock entre canje y desconexión" $?
! grep -qi 'ERROR' "$C4_A"; report "C4b el canje termina sin error" $?
rm -f "$C4_A" "$C4_B"

# ═══════════════ Escritores NO cooperantes en concurrencia ═══════════════
# Ninguna de estas sesiones toma un advisory lock que su equivalente real no
# tome. Los escritores directos hacen el mismo UPDATE que haría el panel (RLS),
# una edge function o quien cambie el límite.

echo ""
echo "== C5: dos escritores DIRECTOS compiten por el último slot =="
$PSQL -q <<'SQL'
DO $$
DECLARE v_org uuid; v_user uuid; v_tier uuid; v_s1 uuid; v_s2 uuid;
BEGIN
    INSERT INTO public.organizations DEFAULT VALUES RETURNING id INTO v_org;
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_user;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_user, v_org);
    INSERT INTO public.user_roles(user_id, role) VALUES (v_user, 'admin');
    INSERT INTO public.membership_tiers(tier_name) VALUES ('C5') RETURNING id INTO v_tier;
    INSERT INTO public.user_subscriptions(user_id, max_domains, membership_tier_id) VALUES (v_user, 1, v_tier);
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_user, 'c5a', 'c5a.test', 'k5a', 'pending') RETURNING id INTO v_s1;
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_user, 'c5b', 'c5b.test', 'k5b', 'pending') RETURNING id INTO v_s2;
    INSERT INTO test_ctx VALUES ('c5_user', v_user::text), ('c5_s1', v_s1::text), ('c5_s2', v_s2::text)
        ON CONFLICT (key) DO UPDATE SET val = EXCLUDED.val;
END
$$;
SQL

C5_A=$(mktemp); C5_B=$(mktemp)
(
  $PSQL -t -A <<'SQL' > "$C5_A" 2>&1
BEGIN;
UPDATE public.sites SET status='active' WHERE id = (SELECT val::uuid FROM test_ctx WHERE key='c5_s1');
SELECT pg_sleep(3);
COMMIT;
SQL
) &
(
  $PSQL -t -A <<'SQL' > "$C5_B" 2>&1
SELECT pg_sleep(1);
BEGIN;
UPDATE public.sites SET status='active' WHERE id = (SELECT val::uuid FROM test_ctx WHERE key='c5_s2');
COMMIT;
SQL
) &
wait

! grep -qi 'ERROR' "$C5_A"; report "C5a el primer escritor directo activa su dominio" $?
grep -qi 'domain_quota_exceeded' "$C5_B"; report "C5b el segundo es rechazado por la frontera" $?
C5_ACTIVE=$($PSQL -t -A -c "SELECT count(*) FROM public.sites WHERE user_id = (SELECT val::uuid FROM test_ctx WHERE key='c5_user') AND status='active';")
[ "$C5_ACTIVE" = "1" ]; report "C5c queda exactamente 1 dominio activo (leído: $C5_ACTIVE)" $?
rm -f "$C5_A" "$C5_B"

echo ""
echo "== C6: canje por RPC y escritor directo simultáneos =="
$PSQL -q <<'SQL'
DO $$
DECLARE v_org uuid; v_user uuid; v_tier uuid; v_s1 uuid; v_s2 uuid;
BEGIN
    INSERT INTO public.organizations DEFAULT VALUES RETURNING id INTO v_org;
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_user;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_user, v_org);
    INSERT INTO public.user_roles(user_id, role) VALUES (v_user, 'admin');
    INSERT INTO public.membership_tiers(tier_name) VALUES ('C6') RETURNING id INTO v_tier;
    INSERT INTO public.user_subscriptions(user_id, max_domains, membership_tier_id) VALUES (v_user, 1, v_tier);
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_user, 'c6a', 'c6a.test', 'k6a', 'pending') RETURNING id INTO v_s1;
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_user, 'c6b', 'c6b.test', 'k6b', 'pending') RETURNING id INTO v_s2;
    INSERT INTO public.linking_tokens(site_id, organization_id, issued_by, token_hash, status, expires_at)
        VALUES (v_s1, v_org, v_user, 'c6-tok', 'issued', now() + interval '15 min');
    INSERT INTO test_ctx VALUES ('c6_user', v_user::text), ('c6_s1', v_s1::text), ('c6_s2', v_s2::text)
        ON CONFLICT (key) DO UPDATE SET val = EXCLUDED.val;
END
$$;
SQL

C6_A=$(mktemp); C6_B=$(mktemp)
(
  $PSQL -t -A <<'SQL' > "$C6_A" 2>&1
BEGIN;
SELECT public.redeem_pairing((SELECT val::uuid FROM test_ctx WHERE key='c6_s1'),
    'linking', 'c6-tok', '1.4.0', '6.5', '8.3', NULL, NULL, 600)->>'status';
SELECT pg_sleep(3);
COMMIT;
SQL
) &
(
  # El UPDATE arranca ANTES de que la RPC commitee: su snapshot de sentencia NO
  # ve el dominio recién activado. Si el recuento del trigger usara ese snapshot
  # en vez de uno fresco, este escritor se colaría. Es el test que discrimina.
  $PSQL -t -A <<'SQL' > "$C6_B" 2>&1
SELECT pg_sleep(1);
BEGIN;
UPDATE public.sites SET status='active' WHERE id = (SELECT val::uuid FROM test_ctx WHERE key='c6_s2');
COMMIT;
SQL
) &
wait

grep -q '^ok$' "$C6_A"; report "C6a el canje por RPC activa el dominio" $?
grep -qi 'domain_quota_exceeded' "$C6_B"; report "C6b el escritor no cooperante es rechazado con snapshot fresco" $?

C6_ACTIVE=$($PSQL -t -A -c "SELECT count(*) FROM public.sites WHERE user_id = (SELECT val::uuid FROM test_ctx WHERE key='c6_user') AND status='active';")
C6_QUOTA=$($PSQL -t -A -c "SELECT max_domains FROM public.user_subscriptions WHERE user_id = (SELECT val::uuid FROM test_ctx WHERE key='c6_user');")
if [ "$C6_ACTIVE" -gt "$C6_QUOTA" ]; then C6_OVER=yes; else C6_OVER=no; fi
echo ""
echo "active=$C6_ACTIVE quota=$C6_QUOTA over_quota=$C6_OVER"
echo ""
[ "$C6_OVER" = "no" ]; report "C6c la organización no supera su límite" $?
rm -f "$C6_A" "$C6_B"

echo ""
echo "== C7: el límite AUMENTA mientras el canje espera =="
$PSQL -q <<'SQL'
DO $$
DECLARE v_org uuid; v_user uuid; v_tier uuid; v_s uuid;
BEGIN
    INSERT INTO public.organizations DEFAULT VALUES RETURNING id INTO v_org;
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_user;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_user, v_org);
    INSERT INTO public.user_roles(user_id, role) VALUES (v_user, 'admin');
    INSERT INTO public.membership_tiers(tier_name) VALUES ('C7') RETURNING id INTO v_tier;
    -- Límite 1 y un dominio ya activo: sin la ampliación, el canje sería quota_exceeded.
    INSERT INTO public.user_subscriptions(user_id, max_domains, membership_tier_id) VALUES (v_user, 1, v_tier);
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_user, 'c7act', 'c7act.test', 'k7a', 'active');
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_user, 'c7', 'c7.test', 'k7b', 'pending') RETURNING id INTO v_s;
    INSERT INTO public.linking_tokens(site_id, organization_id, issued_by, token_hash, status, expires_at)
        VALUES (v_s, v_org, v_user, 'c7-tok', 'issued', now() + interval '15 min');
    INSERT INTO test_ctx VALUES ('c7_s', v_s::text), ('c7_user', v_user::text)
        ON CONFLICT (key) DO UPDATE SET val = EXCLUDED.val;
END
$$;
SQL

C7_A=$(mktemp); C7_B=$(mktemp)
(
  $PSQL -t -A <<'SQL' > "$C7_A" 2>&1
BEGIN;
UPDATE public.user_subscriptions SET max_domains = 5 WHERE user_id = (SELECT val::uuid FROM test_ctx WHERE key='c7_user');
SELECT pg_sleep(2);
COMMIT;
SQL
) &
(
  $PSQL -t -A <<'SQL' > "$C7_B" 2>&1
SELECT pg_sleep(1);
BEGIN;
SELECT public.redeem_pairing((SELECT val::uuid FROM test_ctx WHERE key='c7_s'),
    'linking', 'c7-tok', '1.4.0', '6.5', '8.3', NULL, NULL, 600)->>'status';
COMMIT;
SQL
) &
wait

grep -q '^ok$' "$C7_B"; report "C7a el canje ve la ampliación commiteada y activa" $?
C7_STATUS=$($PSQL -t -A -c "SELECT status FROM public.sites WHERE id = (SELECT val::uuid FROM test_ctx WHERE key='c7_s');")
[ "$C7_STATUS" = "active" ]; report "C7b el site queda activo (leído: $C7_STATUS)" $?
rm -f "$C7_A" "$C7_B"

echo ""
echo "== C8: cambio de organización concurrente con el canje =="
$PSQL -q <<'SQL'
DO $$
DECLARE v_org1 uuid; v_org2 uuid; v_admin1 uuid; v_admin2 uuid; v_member uuid;
        v_tier uuid; v_s uuid;
BEGIN
    INSERT INTO public.membership_tiers(tier_name) VALUES ('C8') RETURNING id INTO v_tier;
    -- Organización 1: llena (límite 1, ya con un activo del miembro).
    INSERT INTO public.organizations DEFAULT VALUES RETURNING id INTO v_org1;
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_admin1;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_admin1, v_org1);
    INSERT INTO public.user_roles(user_id, role) VALUES (v_admin1, 'admin');
    INSERT INTO public.user_subscriptions(user_id, max_domains, membership_tier_id) VALUES (v_admin1, 1, v_tier);
    -- Organización 2: holgada (límite 5).
    INSERT INTO public.organizations DEFAULT VALUES RETURNING id INTO v_org2;
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_admin2;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_admin2, v_org2);
    INSERT INTO public.user_roles(user_id, role) VALUES (v_admin2, 'admin');
    INSERT INTO public.user_subscriptions(user_id, max_domains, membership_tier_id) VALUES (v_admin2, 5, v_tier);
    -- Miembro con un site activo y otro pendiente de canjear.
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_member;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_member, v_org1);
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_member, 'c8act', 'c8act.test', 'k8a', 'active');
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_member, 'c8', 'c8.test', 'k8b', 'pending') RETURNING id INTO v_s;
    INSERT INTO public.linking_tokens(site_id, organization_id, issued_by, token_hash, status, expires_at)
        VALUES (v_s, v_org1, v_member, 'c8-tok', 'issued', now() + interval '15 min');
    INSERT INTO test_ctx VALUES ('c8_s', v_s::text), ('c8_member', v_member::text),
                                ('c8_org2', v_org2::text)
        ON CONFLICT (key) DO UPDATE SET val = EXCLUDED.val;
END
$$;
SQL

C8_A=$(mktemp); C8_B=$(mktemp)
(
  $PSQL -t -A <<'SQL' > "$C8_A" 2>&1
BEGIN;
UPDATE public.profiles SET organization_id = (SELECT val::uuid FROM test_ctx WHERE key='c8_org2')
 WHERE user_id = (SELECT val::uuid FROM test_ctx WHERE key='c8_member');
SELECT pg_sleep(2);
COMMIT;
SQL
) &
(
  $PSQL -t -A <<'SQL' > "$C8_B" 2>&1
SELECT pg_sleep(1);
BEGIN;
SELECT public.redeem_pairing((SELECT val::uuid FROM test_ctx WHERE key='c8_s'),
    'linking', 'c8-tok', '1.4.0', '6.5', '8.3', NULL, NULL, 600)->>'status';
COMMIT;
SQL
) &
wait

! grep -qi 'deadlock' "$C8_A" "$C8_B"; report "C8a no hay deadlock con un cambio de membresía en vuelo" $?
grep -q '^ok$' "$C8_B"; report "C8b el canje decide con la membresía ya commiteada (organización nueva)" $?
C8_OK=$($PSQL -t -A -c "SELECT ((public.get_domain_quota(val::uuid)->>'active_domains')::int <= (public.get_domain_quota(val::uuid)->>'max_domains')::int) FROM test_ctx WHERE key='c8_member';")
[ "$C8_OK" = "t" ]; report "C8c la organización destino no queda por encima de su límite" $?
rm -f "$C8_A" "$C8_B"

# ═══════════════ Cambios de membresía en concurrencia ═══════════════
# Los dos escenarios que justifican el orden de locks. Ninguna sesión toma
# advisory locks a mano: cada una ejecuta la sentencia del escritor real.

echo ""
echo "== C9: dos incorporaciones SIMULTÁNEAS a la misma organización =="
$PSQL -q <<'SQL'
DO $$
DECLARE v_org uuid; v_admin uuid; v_tier uuid; v_x uuid; v_y uuid;
BEGIN
    INSERT INTO public.organizations DEFAULT VALUES RETURNING id INTO v_org;
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_admin;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_admin, v_org);
    INSERT INTO public.user_roles(user_id, role) VALUES (v_admin, 'admin');
    INSERT INTO public.membership_tiers(tier_name) VALUES ('C9') RETURNING id INTO v_tier;
    -- Límite 2 y un activo del admin: sólo cabe UNO de los dos entrantes.
    INSERT INTO public.user_subscriptions(user_id, max_domains, membership_tier_id) VALUES (v_admin, 2, v_tier);
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_admin, 'c9org', 'c9org.test', 'k9o', 'active');

    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_x;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_x, NULL);
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_x, 'c9x', 'c9x.test', 'k9x', 'active');

    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_y;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_y, NULL);
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_y, 'c9y', 'c9y.test', 'k9y', 'active');

    INSERT INTO test_ctx VALUES ('c9_org', v_org::text), ('c9_admin', v_admin::text),
                                ('c9_x', v_x::text), ('c9_y', v_y::text)
        ON CONFLICT (key) DO UPDATE SET val = EXCLUDED.val;
END
$$;
SQL

C9_A=$(mktemp); C9_B=$(mktemp)
(
  $PSQL -t -A <<'SQL' > "$C9_A" 2>&1
BEGIN;
UPDATE public.profiles SET organization_id = (SELECT val::uuid FROM test_ctx WHERE key='c9_org')
 WHERE user_id = (SELECT val::uuid FROM test_ctx WHERE key='c9_x');
SELECT pg_sleep(3);
COMMIT;
SQL
) &
(
  $PSQL -t -A <<'SQL' > "$C9_B" 2>&1
SELECT pg_sleep(1);
BEGIN;
UPDATE public.profiles SET organization_id = (SELECT val::uuid FROM test_ctx WHERE key='c9_org')
 WHERE user_id = (SELECT val::uuid FROM test_ctx WHERE key='c9_y');
COMMIT;
SQL
) &
wait

! grep -qi 'deadlock' "$C9_A" "$C9_B"; report "C9a no hay deadlock entre dos incorporaciones simultáneas" $?
! grep -qi 'ERROR' "$C9_A"; report "C9b la primera incorporación entra" $?
grep -qi 'domain_quota_exceeded' "$C9_B"; report "C9c la segunda es rechazada por la frontera" $?
C9_ACTIVE=$($PSQL -t -A -c "SELECT count(*) FROM public.sites s JOIN public.profiles p ON p.user_id=s.user_id WHERE p.organization_id = (SELECT val::uuid FROM test_ctx WHERE key='c9_org') AND s.status='active';")
[ "$C9_ACTIVE" = "2" ]; report "C9d la organización se queda en 2 activos con límite 2 (leído: $C9_ACTIVE)" $?
rm -f "$C9_A" "$C9_B"

echo ""
echo "== C10: incorporación y activación SIMULTÁNEAS en la misma organización =="
$PSQL -q <<'SQL'
DO $$
DECLARE v_org uuid; v_admin uuid; v_tier uuid; v_x uuid; v_pending uuid;
BEGIN
    INSERT INTO public.organizations DEFAULT VALUES RETURNING id INTO v_org;
    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_admin;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_admin, v_org);
    INSERT INTO public.user_roles(user_id, role) VALUES (v_admin, 'admin');
    INSERT INTO public.membership_tiers(tier_name) VALUES ('C10') RETURNING id INTO v_tier;
    -- Límite 2, un activo del admin y un pendiente suyo: la incorporación de X
    -- (que trae 1 activo) y la activación del pendiente NO caben las dos.
    INSERT INTO public.user_subscriptions(user_id, max_domains, membership_tier_id) VALUES (v_admin, 2, v_tier);
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_admin, 'c10org', 'c10org.test', 'k10o', 'active');
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_admin, 'c10p', 'c10p.test', 'k10p', 'pending') RETURNING id INTO v_pending;

    INSERT INTO auth.users DEFAULT VALUES RETURNING id INTO v_x;
    INSERT INTO public.profiles(user_id, organization_id) VALUES (v_x, NULL);
    INSERT INTO public.sites(user_id, name, domain, api_key, status)
        VALUES (v_x, 'c10x', 'c10x.test', 'k10x', 'active');

    INSERT INTO test_ctx VALUES ('c10_org', v_org::text), ('c10_x', v_x::text), ('c10_pending', v_pending::text)
        ON CONFLICT (key) DO UPDATE SET val = EXCLUDED.val;
END
$$;
SQL

C10_A=$(mktemp); C10_B=$(mktemp)
(
  # Escritor de MEMBRESÍA: sostiene su fila de profiles desde el principio y
  # pide el advisory después.
  $PSQL -t -A <<'SQL' > "$C10_A" 2>&1
BEGIN;
UPDATE public.profiles SET organization_id = (SELECT val::uuid FROM test_ctx WHERE key='c10_org')
 WHERE user_id = (SELECT val::uuid FROM test_ctx WHERE key='c10_x');
SELECT pg_sleep(3);
COMMIT;
SQL
) &
(
  # Escritor de ACTIVACIÓN sobre un site de la organización de destino: pide FOR
  # SHARE sobre los profiles de los miembros. Si ese bloqueo fuera DESPUÉS del
  # advisory, aquí habría deadlock.
  $PSQL -t -A <<'SQL' > "$C10_B" 2>&1
SELECT pg_sleep(1);
BEGIN;
UPDATE public.sites SET status='active' WHERE id = (SELECT val::uuid FROM test_ctx WHERE key='c10_pending');
COMMIT;
SQL
) &
wait

! grep -qi 'deadlock' "$C10_A" "$C10_B"; report "C10a no hay deadlock entre membresía y activación" $?
C10_ACTIVE=$($PSQL -t -A -c "SELECT count(*) FROM public.sites s JOIN public.profiles p ON p.user_id=s.user_id WHERE p.organization_id = (SELECT val::uuid FROM test_ctx WHERE key='c10_org') AND s.status='active';")
C10_QUOTA=2
if [ "$C10_ACTIVE" -gt "$C10_QUOTA" ]; then C10_OVER=yes; else C10_OVER=no; fi
echo ""
echo "active=$C10_ACTIVE quota=$C10_QUOTA over_quota=$C10_OVER"
echo ""
[ "$C10_OVER" = "no" ]; report "C10b la organización no supera su límite (leído: $C10_ACTIVE)" $?
rm -f "$C10_A" "$C10_B"

echo ""
if [ "$FAILURES" -eq 0 ]; then
  echo "OK — todos los escenarios de redeem_pairing pasan"
  exit 0
fi
echo "FALLOS: $FAILURES"
exit 1
