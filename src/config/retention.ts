/**
 * Days that alerts and report deliveries are kept. It has to match the
 * ALERT_RETENTION_DAYS secret of the `cleanup-old-alerts` function, which is
 * what actually deletes the old rows (365 when the secret is not set).
 */
export const ALERT_RETENTION_DAYS = 365;
