// Validación estricta de tipos en la entrada de pair-plugin.
//
// Un array JSON como ["https://ejemplo.test"] no debe convertirse a texto y pasar
// por una URL válida: la validación rechaza todo lo que no sea string. Estos tests
// ejercitan el HANDLER REAL de la edge function: se lee supabase/functions/
// pair-plugin/index.ts, se sustituye únicamente el import de `serve` por un
// stub que captura el handler (para no abrir un puerto) y se le pasan Request
// de verdad. No se toca la base de datos: la validación de tipos responde 400 antes
// de cualquier consulta.
//
// Uso (--no-lock evita que el test toque supabase/functions/deno.lock):
//   deno test --allow-all --no-check --no-lock supabase/tests/pair_plugin_input_test.ts

import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.208.0/assert/mod.ts";

// createClient() exige una URL no vacía; con estas dos variables el cliente se
// construye sin abrir ninguna conexión.
Deno.env.set("SUPABASE_URL", "http://127.0.0.1:9/stub");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "stub-service-role-key");

const FN_PATH = new URL("../functions/pair-plugin/index.ts", import.meta.url);
const SERVE_IMPORT =
  'import { serve } from "https://deno.land/std@0.208.0/http/server.ts";';

async function loadHandler(): Promise<(req: Request) => Promise<Response>> {
  const source = await Deno.readTextFile(FN_PATH);
  if (!source.includes(SERVE_IMPORT)) {
    throw new Error("el import de serve cambió; actualiza el stub del test");
  }
  const patched = source.replace(
    SERVE_IMPORT,
    "const serve = (h: unknown) => { (globalThis as Record<string, unknown>).__pairPluginHandler = h; };",
  )
    // La copia vive en un directorio temporal: los imports relativos pasan a ser
    // absolutos respecto a la función original.
    .replace(/from (['"])(\.{1,2}\/[^'"]+)\1/g, (_match, _quote, specifier) =>
      `from ${JSON.stringify(new URL(specifier, FN_PATH).href)}`);
  const tmpDir = await Deno.makeTempDir();
  const tmpFile = `${tmpDir}/pair-plugin.under-test.ts`;
  await Deno.writeTextFile(tmpFile, patched);
  await import(`file://${tmpFile.replaceAll("\\", "/")}`);
  await Deno.remove(tmpDir, { recursive: true });
  const handler = (globalThis as Record<string, unknown>).__pairPluginHandler;
  if (typeof handler !== "function") {
    throw new Error("no se pudo capturar el handler de pair-plugin");
  }
  return handler as (req: Request) => Promise<Response>;
}

const handler = await loadHandler();

async function post(body: unknown): Promise<{ status: number; json: any }> {
  const res = await handler(
    new Request("https://edge.test/pair-plugin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, json: await res.json() };
}

const VALID_TOKEN = "a".repeat(43);
const TYPE_ERROR = "must be a string";

// ── Rechazo de tipos no-string en home_url / site_url ──

for (const field of ["home_url", "site_url"] as const) {
  const cases: Array<[string, unknown]> = [
    ["array con una URL", ["https://ejemplo.test"]],
    ["array vacío", []],
    ["objeto", { href: "https://ejemplo.test" }],
    ["objeto con toString", { toString: "https://ejemplo.test" }],
    ["booleano", true],
    ["número", 12345],
    ["array anidado", [["https://ejemplo.test"]]],
  ];

  for (const [label, value] of cases) {
    Deno.test(`${field}: ${label} se rechaza`, async () => {
      const { status, json } = await post({
        linking_token: VALID_TOKEN,
        [field]: value,
      });
      assertEquals(status, 400);
      assertEquals(json.success, false);
      assertEquals(json.error, "invalid_request");
      assertStringIncludes(json.message, field);
      assertStringIncludes(json.message, TYPE_ERROR);
    });
  }
}

// ── Las credenciales tampoco se coercionan ──

for (const field of ["linking_token", "bulk_pairing_key", "site_id", "pair_code"] as const) {
  Deno.test(`${field}: un array se rechaza`, async () => {
    const { status, json } = await post({ [field]: ["valor"] });
    assertEquals(status, 400);
    assertEquals(json.error, "invalid_request");
    assertStringIncludes(json.message, field);
    assertStringIncludes(json.message, TYPE_ERROR);
  });
}

// ── Una string válida SÍ pasa la validación de tipos ──

Deno.test("home_url string válida pasa la validación de tipos", async () => {
  const { json } = await post({
    linking_token: VALID_TOKEN,
    home_url: "https://ejemplo.test",
  });
  // Puede fallar más adelante (no hay base de datos), pero NUNCA por el tipo.
  if (json.message) {
    assertEquals(String(json.message).includes(TYPE_ERROR), false, json.message);
  }
});

// ── Esquemas y hosts inválidos siguen rechazándose ──

const badUrls: Array<[string, string]> = [
  ["javascript:", "javascript:alert(1)"],
  ["data:", "data:text/html,<script>1</script>"],
  ["credenciales embebidas", "https://user:pass@ejemplo.test"],
  ["sin esquema http", "ftp://ejemplo.test"],
  ["host vacío", "https://"],
];

for (const [label, url] of badUrls) {
  Deno.test(`home_url ${label} se rechaza`, async () => {
    const { status, json } = await post({
      linking_token: VALID_TOKEN,
      home_url: url,
    });
    assertEquals(status, 400);
    assertEquals(json.error, "invalid_request");
  });
}

// ── Incoherencia entre home_url y site_url ──

Deno.test("home_url y site_url de orígenes distintos se rechazan", async () => {
  const { status, json } = await post({
    linking_token: VALID_TOKEN,
    home_url: "https://uno.test",
    site_url: "https://dos.test",
  });
  assertEquals(status, 400);
  assertEquals(json.error, "invalid_request");
});

// ── El cuerpo debe ser un objeto JSON ──

Deno.test("un array como cuerpo se rechaza", async () => {
  const res = await handler(
    new Request("https://edge.test/pair-plugin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(["https://ejemplo.test"]),
    }),
  );
  assertEquals(res.status, 400);
  const json = await res.json();
  assertEquals(json.error, "invalid_request");
});
