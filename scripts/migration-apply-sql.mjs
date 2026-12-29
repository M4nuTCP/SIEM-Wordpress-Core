// Wraps ONE migration in a transaction that also records it in
// supabase_migrations.schema_migrations, so it can be applied on its own with
// `supabase db query --linked --file <out>` instead of a global `db push`.
// Usage: node scripts/migration-apply-sql.mjs supabase/migrations/<file>.sql <out.sql>
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { createHash } from "node:crypto";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("Usage: node scripts/migration-apply-sql.mjs <migration.sql> <out.sql>");
  process.exit(1);
}
const match = /^(\d{14})_([a-z0-9_]+)\.sql$/.exec(basename(input));
if (!match) throw new Error("Expected supabase/migrations/<version>_<name>.sql");
const [, version, name] = match;
const source = readFileSync(input, "utf8").replace(/\r\n/g, "\n");
const tag = "$migration_" + createHash("sha256").update(source).digest("hex").slice(0, 12) + "$";
if (source.includes(tag)) throw new Error("Dollar-quote tag collision");
writeFileSync(output, [
  "BEGIN;",
  source,
  `INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES ('${version}','${name}',ARRAY[${tag}${source}${tag}]);`,
  "COMMIT;",
  "",
].join("\n"));
console.log(`${output}: ${version}_${name}, sha256 ${createHash("sha256").update(source).digest("hex")}`);
