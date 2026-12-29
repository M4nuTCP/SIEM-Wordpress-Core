// Real handler bodies, with in-memory DB and HTTP adapters only; no live services.
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { normalizeIPAddress } from "../src/utils/ipAddress.ts";
import { normalizeIPTarget } from "../src/utils/ipTarget.ts";
const root = new URL("../", import.meta.url);
type Row = Record<string, any>;
class Database {
  tables: Record<string, Row[]> = {
    sites: [{ id: "s", user_id: "u", domain: "s.example" }],
    site_tokens: [{
      site_id: "s",
      token_hash: "fixture",
      expires_at: "2099-01-01",
    }],
  };
  cap = 73;
  failRead = false;
  failWrite = false;
  discardWrite = false;
  from = (table: string) => new Query(this, table);
  auth = {
    getUser: async () => ({ data: { user: { id: "u" } }, error: null }),
  };
}
class Query {
  filters: ((r: Row) => boolean)[] = [];
  op = "read";
  value: any;
  one = false;
  max = Infinity;
  sorting: Array<[string, boolean]> = [];
  constructor(public db: Database, public table: string) {}
  select(..._args: any[]) {
    return this;
  }
  eq(k: string, v: any) {
    this.filters.push((r) => r[k] === v);
    return this;
  }
  in(k: string, v: any[]) {
    this.filters.push((r) => v.includes(r[k]));
    return this;
  }
  gt(k: string, v: any) {
    this.filters.push((r) => r[k] > v);
    return this;
  }
  order(k: string, o: any = {}) {
    this.sorting.push([k, o.ascending !== false]);
    return this;
  }
  limit(n: number) {
    this.max = n;
    return this;
  }
  single() {
    this.one = true;
    return this;
  }
  maybeSingle() {
    this.one = true;
    return this;
  }
  update(v: any) {
    this.op = "update";
    this.value = v;
    return this;
  }
  insert(v: any) {
    this.op = "insert";
    this.value = v;
    return this;
  }
  then(resolve: any, reject?: any) {
    const table = this.db.tables[this.table] ||= [];
    const error = this.table === "blocked_ips" &&
        (this.op === "read" ? this.db.failRead : this.db.failWrite)
      ? Error("injected DB failure")
      : null;
    let rows = table.filter((r) => this.filters.every((f) => f(r)));
    if (!error && !this.db.discardWrite) {
      if (this.op === "update") {
        rows.forEach((r) => Object.assign(r, this.value));
      }
      if (this.op === "insert") {
        const r = { id: "new-" + table.length, ...this.value };
        table.push(r);
        rows = [r];
      }
    }
    for (const [k, asc] of this.sorting.toReversed()) {
      rows.sort((a, b) =>
        (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (asc ? 1 : -1)
      );
    }
    return Promise.resolve({
      data: error
        ? null
        : this.one
        ? (rows[0] ?? null)
        : rows.slice(0, Math.min(this.max, this.db.cap)).map((r) => ({ ...r })),
      error,
    }).then(resolve, reject);
  }
}
async function loadHandler(
  name: string,
  db: Database,
  statuses: number[] = [200],
) {
  let handler: (r: Request) => Promise<Response> = null!;
  const pushes: Row[] = [];
  (globalThis as any).__ipv6 = {
    serve: (h: typeof handler) => handler = h,
    createClient: () => db,
    fetch: async (_url: string, p: RequestInit) => {
      pushes.push(JSON.parse(String(p.body)));
      return new Response("{}", { status: statuses.shift() ?? 200 });
    },
  };
  // Shared modules (_shared/wordpress-push.ts) call the global fetch.
  globalThis.fetch = (globalThis as any).__ipv6.fetch;
  let text = await Deno.readTextFile(
    new URL(`supabase/functions/${name}/index.ts`, root),
  );
  text = text.replace(
    /import \{ serve \}[^;]+;/,
    "const serve=(globalThis as any).__ipv6.serve;",
  )
    .replace(
      /import \{ createClient \}[^;]+;/,
      "const createClient=(globalThis as any).__ipv6.createClient;",
    )
    .replace(
      /from ['"]([^'"]+)['"]/g,
      (m, p) =>
        p.startsWith(".")
          ? `from '${new URL(
            p,
            new URL(`supabase/functions/${name}/index.ts`, root),
          )}'`
          : m,
    )
    .replace(/Deno\.env\.get\([^)]*\)/g, "'stubbed'");
  await import(
    "data:application/typescript," +
      encodeURIComponent(
        "const fetch=(globalThis as any).__ipv6.fetch;\n" + text +
          `\n//${crypto.randomUUID()}`,
      )
  );
  return {
    pushes,
    call: async (body: Row) =>
      handler(
        new Request("https://test.invalid/", {
          method: "POST",
          headers: {
            Authorization: "Bearer fixture",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        }),
      ),
  };
}
function fixture(alias = "::ffff:c000:280") {
  const db = new Database();
  db.tables.blocked_ips = Array.from(
    { length: 1000 },
    (_, i) => ({
      id: String(i).padStart(5, "0"),
      site_id: "s",
      ip_address: `2001:db8:1::${(i + 1).toString(16)}`,
      is_active: true,
      expires_at: null,
    }),
  );
  db.tables.blocked_ips.push({
    id: "z-alias",
    site_id: "s",
    ip_address: alias,
    is_active: true,
    expires_at: null,
  });
  db.tables.blocked_ips.push({
    id: "z-other-site",
    site_id: "other",
    ip_address: alias,
    is_active: true,
    expires_at: null,
  });
  return db;
}
for (const [stored, requested] of [["192.0.2.99/24", "::ffff:192.0.2.12/120"], ["2001:db8:abcd::1234/48", "2001:DB8:abcd::5678/48"], ["0.0.0.0/0", "192.0.2.1/0"], ["::/0", "2001:db8::1/0"]]) {
  for (const name of ["block-ip", "unblock-ip"]) {
    Deno.test(`${name}: exact CIDR identity ${requested}`, async () => {
      const db = fixture(stored);
      db.tables.blocked_ips.push({ id:"zz-contained", site_id:"s", ip_address:"192.0.2.12", is_active:true, expires_at:null });
      const h = await loadHandler(name, db);
      const response = await h.call({ source:"plugin",site_id:"s",ip_address:requested,duration:"permanent",confirm_cloudflare:true });
      assertEquals(response.status,200,await response.text());
      assertEquals(db.tables.blocked_ips[1000].is_active,name === "block-ip");
      assertEquals(db.tables.blocked_ips[1001].is_active,true);
      assertEquals(db.tables.blocked_ips[1002].is_active,true);
      if (name === "block-ip") assertEquals(db.tables.blocked_ips[1000].expires_at,null);
      const payload = h.pushes[0].payload ?? h.pushes[0];
      assertEquals(payload.ip ?? payload.ip_address,normalizeIPTarget(requested));
    });
  }
}
for (
  const [stored, requested] of [["192.0.2.128", "::ffff:c000:280"], [
    "::ffff:192.0.2.128",
    "192.0.2.128",
  ], ["2001:0DB8:abcd:0000:0000:0000:0000:0001", "2001:db8:abcd::1"]]
) {
  for (const name of ["block-ip", "unblock-ip"]) {
    Deno.test(`${name}: canonical alias beyond server cap ${stored}`, async () => {
      const db = fixture(stored), h = await loadHandler(name, db);
      assertEquals(
        (await h.call({
          source: "plugin",
          site_id: "s",
          ip_address: requested,
          duration: "1h",
        })).status,
        200,
      );
      assertEquals(db.tables.blocked_ips.length, 1002);
      assertEquals(db.tables.blocked_ips[1000].is_active, name === "block-ip");
      assertEquals(db.tables.blocked_ips[1001].is_active, true);
      const payload = h.pushes[0].payload ?? h.pushes[0];
      assertEquals(
        payload.ip ?? payload.ip_address,
        normalizeIPAddress(requested),
      );
    });
  }
}
for (const name of ["block-ip", "unblock-ip"]) {
  for (const failure of ["failRead", "failWrite", "discardWrite"] as const) {
    Deno.test(`${name}: ${failure} cannot report identity success`, async () => {
      const db = fixture();
      db[failure] = true;
      const h = await loadHandler(name, db);
      assertEquals(
        (await h.call({
          source: "plugin",
          site_id: "s",
          ip_address: "192.0.2.128",
          duration: "1h",
        })).status,
        500,
      );
    });
  }
}
Deno.test("block collapses duplicates, preserves expiry and accepts legacy empty ACK", async () => {
  const db = fixture();
  db.tables.blocked_ips.push({
    id: "zz-alias",
    site_id: "s",
    ip_address: "192.0.2.128",
    is_active: true,
  });
  const h = await loadHandler("block-ip", db);
  assertEquals(
    (await h.call({
      site_id: "s",
      ip_address: "192.0.2.128",
      duration: "permanent",
    })).status,
    200,
  );
  const active = db.tables.blocked_ips.filter((r) =>
    r.site_id === "s" && r.is_active &&
    normalizeIPAddress(r.ip_address) === "192.0.2.128"
  );
  assertEquals(active.length, 1);
  assertEquals(active[0].ip_address, "192.0.2.128");
  assertEquals(active[0].expires_at, null);
});
Deno.test("legacy full config fallback remains available", async () => {
  const h = await loadHandler("block-ip", fixture(), [500, 200]);
  assertEquals(
    (await h.call({ site_id: "s", ip_address: "192.0.2.128", duration: "1h" }))
      .status,
    200,
  );
  assertEquals(h.pushes.map((p) => p.action), [
    "push_block",
    "push_full_config",
  ]);
});
Deno.test("SIEM unblock deactivates all aliases and plugin inventory", async () => {
  const db = fixture();
  db.tables.blocked_ips.push({
    id: "zz-alias",
    site_id: "s",
    ip_address: "192.0.2.128",
    is_active: true,
  });
  db.tables.site_configurations = [{
    id: "cfg",
    site_id: "s",
    config_key: "plugin_blocked_ips",
    config_value: [{ ip: "::ffff:192.0.2.128" }, { ip: "192.0.2.128" }, {
      ip: "2001:db8::2",
    }],
  }];
  const h = await loadHandler("unblock-ip", db);
  assertEquals((await h.call({ blocked_ip_id: "z-alias" })).status, 200);
  assertEquals(
    db.tables.blocked_ips.filter((r) =>
      r.site_id === "s" && r.is_active &&
      normalizeIPAddress(r.ip_address) === "192.0.2.128"
    ).length,
    0,
  );
  assertEquals(db.tables.site_configurations[0].config_value, [{
    ip: "2001:db8::2",
  }]);
});
for (const name of ["block-ip", "unblock-ip"]) {
  Deno.test(`${name}: invalid literal rejected without HTTP`, async () => {
    const h = await loadHandler(name, fixture());
    assertEquals(
      (await h.call({
        source: "plugin",
        site_id: "s",
        ip_address: "fe80::1%eth0",
        duration: "1h",
      })).status,
      400,
    );
    assertEquals(h.pushes.length, 0);
  });
}
Deno.test("whitelist UI uses canonical validation and semantic duplicates", async () => {
  for (
    const file of [
      "src/components/mitigation/WhitelistPanel.tsx",
      "src/components/security/GlobalWhitelistPanel.tsx",
    ]
  ) {
    const text = await Deno.readTextFile(new URL(file, root));
    assert(/const (normalizedIP|normalized) = normalizeIPAddress\((newIP|ip)\)/.test(text));
    assert(/normalizeIPAddress\([a-z]\.ip(_address)?\) === normalized/.test(text));
    assert(!text.includes("const ipRegex"));
  }
});
Deno.test("pairing executes canonical validation of incoming IPv6 whitelist", async () => {
  const text = await Deno.readTextFile(
    new URL("supabase/functions/pair-plugin/index.ts", root),
  );
  const statement = text.slice(
    text.indexOf("const validIps = whitelist_ips"),
    text.indexOf("if (validIps.length > 0)"),
  );
  assert(statement.startsWith("const validIps"));
  const module = await import(
    "data:application/typescript," + encodeURIComponent(
      `import {normalizeIPAddress} from '${new URL(
        "src/utils/ipAddress.ts",
        root,
      )}';\n` +
        `export function validate(whitelist_ips: unknown[]) {${statement}; return [...new Set(validIps)];}`,
    )
  );
  assertEquals(
    module.validate([
      "2001:0DB8::1",
      "2001:db8::1",
      "::ffff:c000:280",
      "192.0.2.128",
      "broken",
      "fe80::1%eth0",
    ]),
    ["2001:db8::1", "192.0.2.128"],
  );
});
