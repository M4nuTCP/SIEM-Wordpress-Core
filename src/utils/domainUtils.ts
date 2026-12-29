/**
 * Utility functions for domain handling and display
 */

/**
 * Clean domain display by removing protocol prefixes
 * Converts "http://site.example" or "https://site.example" to "site.example"
 */
export const cleanDomainDisplay = (domain: string): string => {
  return domain.replace(/^https?:\/\//, '').replace(/\/$/, '')
}

/**
 * Get the protocol from a domain URL
 * Returns 'http' or 'https' if present, otherwise null
 */
export const getDomainProtocol = (domain: string): string | null => {
  const match = domain.match(/^(https?):\/\//)
  return match ? match[1] : null
}

/**
 * Ensure domain has protocol for API calls
 * Adds https:// if no protocol is present
 */
export const ensureDomainProtocol = (domain: string): string => {
  if (domain.startsWith('http://') || domain.startsWith('https://')) {
    return domain
  }
  return `https://${domain}`
}