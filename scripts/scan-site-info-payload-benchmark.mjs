import { performance } from "node:perf_hooks";

const sites = Number(process.env.SITES || 1000);
const pluginsPerSite = Number(process.env.PLUGINS_PER_SITE || 45);
const themesPerSite = Number(process.env.THEMES_PER_SITE || 8);

function makeComponent(prefix, index) {
  return {
    name: `${prefix} ${index}`,
    slug: `${prefix.toLowerCase()}-${index}`,
    version: `1.${index % 20}.${index % 9}`,
    latest_version: `1.${index % 20}.${(index % 9) + 1}`,
    status: index % 17 === 0 ? "inactive" : "active",
    update_available: index % 11 === 0,
  };
}

const started = performance.now();
let totalPayloadBytes = 0;
let totalComponents = 0;
let outdatedComponents = 0;

for (let site = 1; site <= sites; site += 1) {
  const payload = {
    site_id: `site-${site}`,
    wordpress_core: {
      version: `6.${site % 7}.${site % 4}`,
      update_available: site % 13 === 0,
    },
    php_version: `8.${site % 4}`,
    mysql_version: "8.0",
    plugins: Array.from({ length: pluginsPerSite }, (_, index) => makeComponent("Plugin", index + 1)),
    themes: Array.from({ length: themesPerSite }, (_, index) => makeComponent("Theme", index + 1)),
  };

  const serialized = JSON.stringify(payload);
  totalPayloadBytes += Buffer.byteLength(serialized);
  totalComponents += payload.plugins.length + payload.themes.length;
  outdatedComponents += payload.plugins.filter((plugin) => plugin.update_available).length;
  outdatedComponents += payload.themes.filter((theme) => theme.update_available).length;
}

const elapsedMs = performance.now() - started;

console.log(JSON.stringify({
  input: {
    sites,
    pluginsPerSite,
    themesPerSite,
    totalComponents,
  },
  result: {
    elapsedMs: Number(elapsedMs.toFixed(2)),
    avgPayloadKbPerSite: Number((totalPayloadBytes / sites / 1024).toFixed(2)),
    totalPayloadMb: Number((totalPayloadBytes / 1024 / 1024).toFixed(2)),
    outdatedComponents,
  },
}, null, 2));
