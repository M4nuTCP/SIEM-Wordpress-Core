// Texts of the alert that check-heartbeat-timeouts stores when it confirms that
// a site stopped reporting. An HTTP answer never proves that the site is fine,
// nor its absence a global outage.
export function connectionAlertCopy(kind: string, domain: string) {
  if (kind === 'website_unreachable') {
    return {
      severity: 'high',
      summary: `The website does not respond from SIEM WordPress: ${domain}`,
      description:
        'The plugin is not reporting and the external check got no response either. The check was repeated. There may be an availability problem, or SIEM WordPress may not be able to reach the site. This does not prove a global outage.',
    };
  }
  if (kind === 'website_http_error') {
    return {
      severity: 'high',
      summary: `The website responds with an error: ${domain}`,
      description:
        'The plugin is not reporting and the external check received an HTTP error from the server. Check the service and the communication of the plugin.',
    };
  }
  if (kind === 'plugin_signal_lost') {
    return {
      severity: 'medium',
      summary: `The website responds; the plugin signal is missing: ${domain}`,
      description:
        'The website answered the external check, but the communication of the plugin could not be confirmed. Check WP-Cron, the cache and the access to the WordPress API. An HTTP response does not confirm that the whole website works correctly.',
    };
  }
  return {
    severity: 'medium',
    summary: `The plugin signal cannot be confirmed: ${domain}`,
    description:
      'The heartbeat is late and a safe external check could not be completed. This does not mean that the website is down.',
  };
}
