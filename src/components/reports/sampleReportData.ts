import { SAMPLE_REPORT_DATA, type ReportData } from '@/types/reportTemplate';

/** Overlays translated texts on the sample rows; figures, dates and addresses stay shared. */
const withTexts = <T extends object>(rows: T[], texts: Partial<T>[]): T[] =>
  rows.map((row, i) => ({ ...row, ...texts[i] }));

const SAMPLE_REPORT_DATA_EN: ReportData = {
  ...SAMPLE_REPORT_DATA,
  client: { ...SAMPLE_REPORT_DATA.client, name: 'Client Company' },
  period: { ...SAMPLE_REPORT_DATA.period, label: 'February 2026' },
  threatTypes: withTexts(SAMPLE_REPORT_DATA.threatTypes, [
    { displayName: 'Unauthorized login attempts', description: 'Someone tried to guess the password of your WordPress admin panel repeatedly and automatically.' },
    { displayName: 'Bots scanning for vulnerabilities', description: 'Automated programs that look for weak points in your site to try to exploit them later.' },
    { displayName: 'Malicious injection attempts', description: 'Attempts to insert harmful code in forms or in the URL of your site to manipulate the database or show fake content.' },
    { displayName: 'Unauthorized file changes', description: 'Suspicious changes were detected in server files that were not made by the maintenance team.' },
    { displayName: 'Plugin vulnerabilities', description: 'Installed extensions with known security flaws that external attackers could exploit.' },
    { displayName: 'Suspicious configuration changes', description: 'Changes to the WordPress or server configuration outside the usual maintenance hours.' },
  ]),
  updates: withTexts(SAMPLE_REPORT_DATA.updates, [
    { category: 'Payment gateway' },
    { category: 'Contact forms' },
    { category: 'Online store' },
    { category: 'Page builder' },
    { category: 'SEO' },
    { category: 'Backups' },
    { category: 'Security suite' },
    { category: 'Cache and speed' },
    { category: 'Additional security' },
  ]),
  alerts: withTexts(SAMPLE_REPORT_DATA.alerts, [
    { summary: 'Critical vulnerability in WooCommerce Payments', description: 'Critical vulnerability in the WooCommerce Payments plugin — admin access without password' },
    { summary: 'Massive attack on the login page', description: 'Massive attack on the login page — 2,847 attempts in 15 minutes' },
    { summary: 'Unauthorized configuration change', description: 'Unauthorized change in a server configuration file' },
    { summary: 'Failed admin login attempts', description: 'Multiple failed login attempts to the admin panel' },
    { summary: 'Malicious code injection', description: 'Attempt to inject malicious code in the store' },
    { summary: 'Massive vulnerability scan', description: 'Bot scanning the site for vulnerabilities on a large scale' },
    { summary: 'Security flaw in a form', description: 'Security flaw in the contact form — malicious code inserted' },
    { summary: 'Access to internal files', description: 'Attempt to access internal server files' },
  ]),
  blockedIPs: withTexts(SAMPLE_REPORT_DATA.blockedIPs, [
    { reason: 'Massive brute force (2,847 attempts)' },
    { reason: 'Repeated brute force login', duration: '7 days' },
    { reason: 'SQL injection detected' },
    { reason: 'Aggressive scanner (WPScan)', duration: '24 hours' },
    { reason: 'Path traversal detected' },
    { reason: 'Unauthorized admin user creation' },
    { reason: 'Credential stuffing (412 attempts)', duration: '7 days' },
  ]),
  mitigations: withTexts(SAMPLE_REPORT_DATA.mitigations, [
    { reason: 'Brute force threshold exceeded (50 req/min)' },
    { reason: 'Repeated failed login' },
    { reason: 'SQL injection pattern detected' },
    { reason: 'Automated scanner detected' },
    { reason: 'Path traversal detected' },
    { reason: 'Unauthorized admin user creation' },
  ]),
  timelineEvents: withTexts(SAMPLE_REPORT_DATA.timelineEvents ?? [], [
    { title: 'Critical vulnerability detected', description: 'WooCommerce Payments plugin with admin access without password. Update applied automatically.' },
    { title: 'Brute force attack blocked', description: 'IP 203.0.113.77 blocked after multiple failed login attempts.' },
    { title: 'WooCommerce update', description: 'WooCommerce updated from 8.4.0 to 8.5.1 on shop.example.' },
    { title: 'Massive attack mitigated', description: '2,847 attempts in 15 minutes from IP 203.0.113.47. Blocked permanently.' },
    { title: 'Configuration file modified', description: 'Unauthorized change on blog.example detected and under review.' },
    { title: 'Jetpack updated', description: 'Jetpack security update 12.8 → 12.9 on blog.example.' },
  ]),
};

/** Sample data for the previews, in the language of the report. */
export function getSampleReportData(lang: string): ReportData {
  return lang === 'en' ? SAMPLE_REPORT_DATA_EN : SAMPLE_REPORT_DATA;
}
