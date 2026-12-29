/**
 * Advanced version comparison utilities for WordPress plugins and themes
 * Handles semantic versioning, WordPress-specific version patterns, and vulnerability ranges
 */

export interface VersionRange {
  operator: string;
  version: string;
}

/**
 * Compare two semantic versions
 * Returns: -1 if v1 < v2, 0 if v1 === v2, 1 if v1 > v2
 */
export function compareVersions(version1: string, version2: string): number {
  // Normalize versions by removing common prefixes and suffixes
  const v1 = normalizeVersion(version1);
  const v2 = normalizeVersion(version2);

  const v1parts = v1.split('.').map(part => {
    // Handle alpha, beta, rc versions
    const match = part.match(/(\d+)([a-zA-Z]+)?(\d+)?/);
    if (match) {
      const num = parseInt(match[1]);
      const suffix = match[2];
      const suffixNum = match[3] ? parseInt(match[3]) : 0;
      
      // Convert suffixes to numbers for comparison
      let suffixValue = 1000; // Default for stable
      if (suffix) {
        switch (suffix.toLowerCase()) {
          case 'alpha':
          case 'a':
            suffixValue = 100 + suffixNum;
            break;
          case 'beta':
          case 'b':
            suffixValue = 200 + suffixNum;
            break;
          case 'rc':
          case 'release-candidate':
            suffixValue = 900 + suffixNum;
            break;
          default:
            suffixValue = 1000;
        }
      }
      
      return { num, suffix: suffixValue };
    }
    return { num: parseInt(part) || 0, suffix: 1000 };
  });

  const v2parts = v2.split('.').map(part => {
    const match = part.match(/(\d+)([a-zA-Z]+)?(\d+)?/);
    if (match) {
      const num = parseInt(match[1]);
      const suffix = match[2];
      const suffixNum = match[3] ? parseInt(match[3]) : 0;
      
      let suffixValue = 1000;
      if (suffix) {
        switch (suffix.toLowerCase()) {
          case 'alpha':
          case 'a':
            suffixValue = 100 + suffixNum;
            break;
          case 'beta':
          case 'b':
            suffixValue = 200 + suffixNum;
            break;
          case 'rc':
          case 'release-candidate':
            suffixValue = 900 + suffixNum;
            break;
          default:
            suffixValue = 1000;
        }
      }
      
      return { num, suffix: suffixValue };
    }
    return { num: parseInt(part) || 0, suffix: 1000 };
  });

  const maxLength = Math.max(v1parts.length, v2parts.length);

  for (let i = 0; i < maxLength; i++) {
    const v1part = v1parts[i] || { num: 0, suffix: 1000 };
    const v2part = v2parts[i] || { num: 0, suffix: 1000 };

    if (v1part.num < v2part.num) return -1;
    if (v1part.num > v2part.num) return 1;
    
    // If main numbers are equal, compare suffix versions
    if (v1part.suffix < v2part.suffix) return -1;
    if (v1part.suffix > v2part.suffix) return 1;
  }

  return 0;
}

/**
 * Normalize version string for comparison
 */
function normalizeVersion(version: string): string {
  return version
    .replace(/^v/, '') // Remove 'v' prefix
    .replace(/[_-]/g, '.') // Replace underscores and hyphens with dots
    .replace(/\.+/g, '.') // Remove duplicate dots
    .replace(/\.$/, '') // Remove trailing dot
    .toLowerCase();
}

/**
 * Parse version range string into operator and version
 */
export function parseVersionRange(rangeString: string): VersionRange | null {
  const trimmed = rangeString.trim();
  
  // Handle specific patterns
  const patterns = [
    { regex: /^>=\s*(.+)$/, operator: '>=' },
    { regex: /^<=\s*(.+)$/, operator: '<=' },
    { regex: /^>\s*(.+)$/, operator: '>' },
    { regex: /^<\s*(.+)$/, operator: '<' },
    { regex: /^=\s*(.+)$/, operator: '=' },
    { regex: /^\*(.+)$/, operator: 'startsWith' },
    { regex: /^(.+)\*$/, operator: 'startsWith' },
  ];

  for (const pattern of patterns) {
    const match = trimmed.match(pattern.regex);
    if (match) {
      return {
        operator: pattern.operator,
        version: match[1].trim()
      };
    }
  }

  // Default to exact match
  return {
    operator: '=',
    version: trimmed
  };
}

/**
 * Check if a version satisfies a version range
 */
export function satisfiesRange(currentVersion: string, rangeString: string): boolean {
  const range = parseVersionRange(rangeString);
  if (!range) return false;

  const comparison = compareVersions(currentVersion, range.version);

  switch (range.operator) {
    case '>=':
      return comparison >= 0;
    case '<=':
      return comparison <= 0;
    case '>':
      return comparison > 0;
    case '<':
      return comparison < 0;
    case '=':
      return comparison === 0;
    case 'startsWith':
      return normalizeVersion(currentVersion).startsWith(normalizeVersion(range.version));
    default:
      return false;
  }
}

/**
 * Check if current version is vulnerable based on vulnerable versions and patched version
 */
export function isVersionVulnerable(
  currentVersion: string,
  vulnerableVersions: string[],
  patchedVersion?: string | null
): boolean {
  if (!vulnerableVersions || vulnerableVersions.length === 0) {
    // If no vulnerable versions specified, check if current is below patch version
    if (patchedVersion) {
      return compareVersions(currentVersion, patchedVersion) < 0;
    }
    return false;
  }

  // First check if version is patched
  if (patchedVersion && compareVersions(currentVersion, patchedVersion) >= 0) {
    return false;
  }

  // Check against vulnerable version patterns
  return vulnerableVersions.some(vulnVersion => {
    // Handle wildcard patterns
    if (vulnVersion.includes('*')) {
      const pattern = vulnVersion.replace('*', '');
      return normalizeVersion(currentVersion).startsWith(normalizeVersion(pattern));
    }

    // Handle range patterns
    if (vulnVersion.includes('<') || vulnVersion.includes('>') || vulnVersion.includes('=')) {
      return satisfiesRange(currentVersion, vulnVersion);
    }

    // Handle version lists (e.g., "1.0,1.1,1.2")
    if (vulnVersion.includes(',')) {
      const versions = vulnVersion.split(',').map(v => v.trim());
      return versions.some(v => compareVersions(currentVersion, v) === 0);
    }

    // Exact match
    return compareVersions(currentVersion, vulnVersion) === 0;
  });
}

/**
 * Get vulnerability status for a plugin/theme version
 */
export function getVulnerabilityStatus(
  currentVersion: string,
  vulnerableVersions: string[],
  patchedVersion?: string | null
): {
  isVulnerable: boolean;
  status: 'safe' | 'vulnerable' | 'patched' | 'unknown';
  recommendation?: string;
} {
  const isVuln = isVersionVulnerable(currentVersion, vulnerableVersions, patchedVersion);

  if (!isVuln) {
    if (patchedVersion && compareVersions(currentVersion, patchedVersion) >= 0) {
      return {
        isVulnerable: false,
        status: 'patched',
        recommendation: 'Version is patched and safe'
      };
    }
    return {
      isVulnerable: false,
      status: 'safe',
      recommendation: 'Version appears to be safe'
    };
  }

  const recommendation = patchedVersion 
    ? `Update to version ${patchedVersion} or higher`
    : 'Update to the latest version';

  return {
    isVulnerable: true,
    status: 'vulnerable',
    recommendation
  };
}

/**
 * Generate version suggestions for remediation
 */
export function generateVersionSuggestions(
  currentVersion: string,
  patchedVersion?: string | null,
  latestVersion?: string | null
): string[] {
  const suggestions: string[] = [];

  if (patchedVersion) {
    suggestions.push(`Update to patched version: ${patchedVersion}`);
  }

  if (latestVersion && latestVersion !== patchedVersion) {
    suggestions.push(`Update to latest version: ${latestVersion}`);
  }

  if (suggestions.length === 0) {
    suggestions.push('Check for available updates');
  }

  return suggestions;
}

/**
 * Get version delta (major, minor, patch) between two versions
 */
export function getVersionDelta(current: string, latest: string): 'major' | 'minor' | 'patch' | 'unknown' {
  const v1 = normalizeVersion(current).split('.');
  const v2 = normalizeVersion(latest).split('.');

  const major1 = parseInt(v1[0]) || 0;
  const minor1 = parseInt(v1[1]) || 0;
  const patch1 = parseInt(v1[2]) || 0;

  const major2 = parseInt(v2[0]) || 0;
  const minor2 = parseInt(v2[1]) || 0;
  const patch2 = parseInt(v2[2]) || 0;

  if (major2 > major1) return 'major';
  if (minor2 > minor1) return 'minor';
  if (patch2 > patch1) return 'patch';
  
  return 'unknown';
}