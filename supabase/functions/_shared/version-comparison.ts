/**
 * Advanced version comparison utilities for WordPress plugins and themes
 * Shared utilities for Edge Functions
 */

/**
 * Compare two semantic versions
 * Returns: -1 if v1 < v2, 0 if v1 === v2, 1 if v1 > v2
 */
export function compareVersions(version1: string, version2: string): number {
  const v1 = normalizeVersion(version1);
  const v2 = normalizeVersion(version2);

  const v1parts = v1.split('.').map(part => {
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
    
    if (v1part.suffix < v2part.suffix) return -1;
    if (v1part.suffix > v2part.suffix) return 1;
  }

  return 0;
}

/**
 * Normalize version string for comparison
 */
export function normalizeVersion(version: string): string {
  return version
    .replace(/^v/, '')
    .replace(/[_-]/g, '.')
    .replace(/\.+/g, '.')
    .replace(/\.$/, '')
    .toLowerCase();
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