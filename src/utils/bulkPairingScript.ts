// Shell scripts of the bulk pairing assistant. The panel only generates the
// text; the operator reviews it and runs it on the server.
//
// The plugin is always installed from the ZIP of its GitHub release, checked
// against the published SHA-256. It is never installed by a WordPress.org slug.

const PLUGIN_SLUG = "siem-wordpress";
const DEFAULT_SCAN = "find /home /var/www -maxdepth 4 -name wp-config.php -type f";
const SEPARATOR = "-".repeat(80);

export interface SanitizedDetection {
  configs: string[];
  ignoredCount: number;
  unsafeCount: number;
}

export interface InstallScriptOptions {
  pairingKey: string;
  /** Base URL of the Edge Functions of this panel (https://<ref>.supabase.co/functions/v1). */
  backendUrl: string;
  zipUrl: string;
  zipSha256Url: string;
  configs: string[];
}

function isSafeWpConfigPath(value: string) {
  return /^\/[A-Za-z0-9._~+/@:-]+\/wp-config\.php$/.test(value);
}

function normalizePath(value: string) {
  return value.replace(/\/+/g, "/").replace(/\/$/, "");
}

function dirname(value: string) {
  return normalizePath(value.replace(/\/wp-config\.php$/, ""));
}

/** Single-quoted shell literal. Line breaks are dropped. */
function shellQuote(value: string) {
  return "'" + value.replace(/[\r\n]+/g, "").replace(/'/g, "'\\''") + "'";
}

export function sanitizeDetectedConfigs(output: string): SanitizedDetection {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^['"]|['"]$/g, ""))
    .filter(Boolean);
  const paths = lines.filter((line) => line.endsWith("/wp-config.php"));
  const candidates = Array.from(new Set(paths.map(normalizePath)));
  const configs = candidates.filter(isSafeWpConfigPath);

  return {
    configs,
    ignoredCount: lines.length - paths.length,
    unsafeCount: candidates.length - configs.length,
  };
}

/** Configs whose site printed "[OK] Valid WordPress: <path>" in the precheck. */
export function parsePrecheckOkConfigs(output: string, detectedConfigs: string[]) {
  const detectedByPath = new Map(
    detectedConfigs.map((config) => [dirname(config), config]),
  );
  const okPaths = Array.from(
    new Set(
      output
        .split(/\r?\n/)
        .map((line) => line.match(/\[OK\]\s+Valid WordPress:\s+(\/[A-Za-z0-9._~+/@:-]+)/)?.[1])
        .filter((value): value is string => Boolean(value))
        .map(normalizePath),
    ),
  );

  return okPaths
    .map((path) => detectedByPath.get(path))
    .filter((value): value is string => Boolean(value));
}

function wrapBashCommand(lines: string[]) {
  return [
    "bash <<'SIEMWP_BULK_SCRIPT'",
    "set -u",
    ...lines,
    "SIEMWP_BULK_SCRIPT",
  ].join("\n");
}

function sitesList(configs: string[]) {
  return [
    "mapfile -t siemwp_sites <<'SIEMWP_SITES'",
    ...(configs.length
      ? configs
      : ["# Paste the result of the previous step in the assistant first."]),
    "SIEMWP_SITES",
  ];
}

// Runs every command of a site as the owner of its wp-config.php. When the
// script does not run as root, everything runs as the current user. The script
// itself is read from stdin, so WP-CLI must not consume it (</dev/null).
const SITE_PREAMBLE = [
  '  path="$(dirname "$config")"',
  '  site_user="$(stat -c "%U" "$config" 2>/dev/null || stat -f "%Su" "$config" 2>/dev/null || true)"',
  '  if [ "$(id -u)" = "0" ] && command -v sudo >/dev/null 2>&1 && [ -n "$site_user" ] && [ "$site_user" != "root" ]; then',
  '    as_user=(sudo -u "$site_user" --)',
  "  else",
  "    as_user=(env)",
  "  fi",
  '  wp_cmd=("${as_user[@]}" wp --path="$path")',
];

export function buildDetectionCommand() {
  return wrapBashCommand([
    "# Detect WordPress. Review this list before you continue.",
    "mapfile -t siemwp_sites < <(" + DEFAULT_SCAN + ")",
    'printf "Detected %s WordPress installations\\n" "${#siemwp_sites[@]}"',
    'printf "\\n------------------------------------- Copy -------------------------------------\\n\\n"',
    '[ "${#siemwp_sites[@]}" -eq 0 ] || printf "%s\\n" "${siemwp_sites[@]}"',
    'printf "\\n' + SEPARATOR + '\\n"',
  ]);
}

export function buildPrecheckCommand(configs: string[]) {
  return wrapBashCommand([
    "# WordPress precheck. It does not install or change anything.",
    ...sitesList(configs),
    "",
    'printf "\\n--------------------------- Copy the precheck result ---------------------------\\n"',
    'for config in "${siemwp_sites[@]}"; do',
    ...SITE_PREAMBLE,
    '  printf "\\n[SIEM WordPress precheck] %s\\n" "$path"',
    '  if "${wp_cmd[@]}" core is-installed </dev/null; then',
    '    printf "[OK] Valid WordPress: %s\\n" "$path"',
    "  else",
    '    printf "[ERROR] Not a valid WordPress: %s\\n" "$path"',
    "  fi",
    "done",
    'printf "\\n' + SEPARATOR + '\\n"',
  ]);
}

export function buildInstallCommand({
  pairingKey,
  backendUrl,
  zipUrl,
  zipSha256Url,
  configs,
}: InstallScriptOptions) {
  return wrapBashCommand([
    "# Install or update SIEM WordPress and pair. Each site prints OK or ERROR and the rest continue.",
    ...sitesList(configs),
    "",
    "siemwp_pairing_key=" + shellQuote(pairingKey),
    "siemwp_backend_url=" + shellQuote(backendUrl),
    "siemwp_zip_url=" + shellQuote(zipUrl),
    "siemwp_sha256_url=" + shellQuote(zipSha256Url),
    "",
    "# Download the release once and check it before touching any site.",
    'siemwp_tmp="$(mktemp -d /tmp/siem-wordpress.XXXXXXXX)" || { printf "[ERROR] Could not create a temporary directory. Nothing was changed.\\n"; exit 1; }',
    "trap 'rm -rf \"$siemwp_tmp\"' EXIT",
    'siemwp_zip="$siemwp_tmp/' + PLUGIN_SLUG + '.zip"',
    "siemwp_fetch() {",
    "  if command -v curl >/dev/null 2>&1; then",
    '    curl -fsSL --retry 2 -o "$2" "$1" </dev/null',
    "  elif command -v wget >/dev/null 2>&1; then",
    '    wget -q -O "$2" "$1" </dev/null',
    "  else",
    '    printf "[ERROR] curl or wget is required.\\n"; return 1',
    "  fi",
    "}",
    "siemwp_verify() (",
    '  cd "$siemwp_tmp" || exit 1',
    "  if command -v sha256sum >/dev/null 2>&1; then",
    '    sha256sum -c "' + PLUGIN_SLUG + '.zip.sha256"',
    "  elif command -v shasum >/dev/null 2>&1; then",
    '    shasum -a 256 -c "' + PLUGIN_SLUG + '.zip.sha256"',
    "  else",
    '    printf "[ERROR] sha256sum or shasum is required.\\n"; exit 1',
    "  fi",
    ")",
    'if ! siemwp_fetch "$siemwp_zip_url" "$siemwp_zip" || ! siemwp_fetch "$siemwp_sha256_url" "$siemwp_zip.sha256"; then',
    '  printf "[ERROR] Could not download SIEM WordPress from GitHub. Nothing was changed.\\n"; exit 1',
    "fi",
    "if ! siemwp_verify; then",
    '  printf "[ERROR] The checksum of the downloaded ZIP is not correct. Nothing was changed.\\n"; exit 1',
    "fi",
    "# Every site user must be able to read the ZIP.",
    'chmod 755 "$siemwp_tmp" && chmod 644 "$siemwp_zip"',
    "",
    'printf "\\n------------------------------ Deployment result ------------------------------\\n"',
    'for config in "${siemwp_sites[@]}"; do',
    ...SITE_PREAMBLE,
    '  printf "\\n[SIEM WordPress install+connect] %s\\n" "$path"',
    '  "${wp_cmd[@]}" core is-installed </dev/null || { printf "[ERROR] Not a valid WordPress: %s\\n" "$path"; continue; }',
    '  "${wp_cmd[@]}" plugin install "$siemwp_zip" --activate --force </dev/null || { printf "[ERROR] Could not install SIEM WordPress: %s\\n" "$path"; continue; }',
    '  "${wp_cmd[@]}" plugin is-active ' + PLUGIN_SLUG + ' </dev/null || { printf "[ERROR] SIEM WordPress is not active: %s\\n" "$path"; continue; }',
    "  # Private data directories, created with the user of the site.",
    '  siemwp_dirs=("$path/wp-content/uploads/siem-wordpress-data" "$path/wp-content/siem-wordpress-data/logs" "$path/wp-content/siem-wordpress-data/firewall")',
    '  "${as_user[@]}" mkdir -p "${siemwp_dirs[@]}" 2>/dev/null || true',
    '  "${as_user[@]}" chmod -R u+rwX,go+rX "$path/wp-content/uploads/siem-wordpress-data" "$path/wp-content/siem-wordpress-data" 2>/dev/null || true',
    "  # Backend of this panel: constant in wp-config.php or, if the file is read-only, option.",
    '  "${wp_cmd[@]}" config set SIEMWP_BASE_URL "$siemwp_backend_url" --type=constant </dev/null || \\',
    '    "${wp_cmd[@]}" option update siemwp_base_url "$siemwp_backend_url" </dev/null || { printf "[ERROR] Could not set the backend URL: %s\\n" "$path"; continue; }',
    '  if "${wp_cmd[@]}" ' + PLUGIN_SLUG + ' connect --pairing-key="$siemwp_pairing_key" --force </dev/null; then',
    '    printf "[OK] %s\\n" "$path"',
    "  else",
    '    printf "[ERROR] %s\\n" "$path"',
    "  fi",
    "done",
    'printf "\\n' + SEPARATOR + '\\n"',
  ]);
}
