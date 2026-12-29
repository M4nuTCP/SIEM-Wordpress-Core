// Environment configuration for SIEM WordPress.
//
// Everything deployment-specific comes from Vite env variables (see .env.example):
//   VITE_SUPABASE_URL              URL of your Supabase project (or local stack)
//   VITE_SUPABASE_PUBLISHABLE_KEY  its anon / publishable key
//   VITE_WORDPRESS_PLUGIN_URL      (optional) page where users download the plugin ZIP
//   VITE_SITE_PREVIEWS             (optional) "true" shows screenshots of the sites
//                                  (their domains are sent to the WordPress.com mShots service)
//   VITE_ENABLE_GOOGLE_LOGIN       (optional) "true" shows "Sign in with Google" on the login
//                                  page; the Google provider must be enabled in Supabase Auth
//
// When they are missing the app falls back to a local Supabase stack
// (http://127.0.0.1:54321) so the static /demo pages still render.
const FALLBACK_SUPABASE_URL = "http://127.0.0.1:54321";
const FALLBACK_PUBLISHABLE_KEY = "missing-publishable-key";

const PLUGIN_RELEASES = "https://github.com/M4nuTCP/SIEM-Wordpress-Plugin/releases";

const env = import.meta.env as Record<string, string | undefined>;
const clean = (v: string | undefined) => v?.trim() || undefined;
const isEnabled = (v: string | undefined) => ["1", "true"].includes(clean(v)?.toLowerCase() ?? "");

const SUPABASE_URL = (clean(env.VITE_SUPABASE_URL) ?? FALLBACK_SUPABASE_URL).replace(/\/+$/, "");
const SUPABASE_PUBLISHABLE_KEY =
  clean(env.VITE_SUPABASE_PUBLISHABLE_KEY) ?? clean(env.VITE_SUPABASE_ANON_KEY) ?? FALLBACK_PUBLISHABLE_KEY;

const BACKEND_CONFIGURED = Boolean(clean(env.VITE_SUPABASE_URL)) && SUPABASE_PUBLISHABLE_KEY !== FALLBACK_PUBLISHABLE_KEY;

if (!BACKEND_CONFIGURED) {
  console.warn(
    "[config] VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY are not set; only the static /demo pages will work."
  );
}

export const ENV_CONFIG = {
  /** False when the build has no Supabase URL or key: the login page says so. */
  BACKEND_CONFIGURED,
  SUPABASE_URL,
  SUPABASE_ANON_KEY: SUPABASE_PUBLISHABLE_KEY,
  PROJECT_ID: new URL(SUPABASE_URL).hostname.split(".")[0],

  // API Endpoints
  EDGE_FUNCTIONS_URL: `${SUPABASE_URL}/functions/v1`,

  // Plugin (distributed as a ZIP in GitHub releases, not in the WordPress directory)
  PLUGIN: {
    /** Page with the ZIP to upload in Plugins > Add New > Upload Plugin. */
    DOWNLOAD_URL: clean(env.VITE_WORDPRESS_PLUGIN_URL) ?? `${PLUGIN_RELEASES}/latest`,
    /** Direct files, used by the bulk pairing script. */
    ZIP_URL: `${PLUGIN_RELEASES}/latest/download/siem-wordpress.zip`,
    ZIP_SHA256_URL: `${PLUGIN_RELEASES}/latest/download/siem-wordpress.zip.sha256`,
  },

  /** Plugin reference of this repository; health warnings link to its anchors. */
  PLUGIN_REFERENCE_URL: "https://github.com/M4nuTCP/SIEM-Wordpress-Core/blob/main/docs/plugin-reference.md",

  /** Site screenshots in the domain cards. Off unless VITE_SITE_PREVIEWS is "true". */
  SITE_PREVIEWS: isEnabled(env.VITE_SITE_PREVIEWS),

  /** "Sign in with Google" button. Off unless VITE_ENABLE_GOOGLE_LOGIN is "true". */
  GOOGLE_LOGIN: isEnabled(env.VITE_ENABLE_GOOGLE_LOGIN),
} as const;

export type EnvironmentConfig = typeof ENV_CONFIG;
