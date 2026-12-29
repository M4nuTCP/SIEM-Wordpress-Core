/** Evidence-based wording shared by the dashboard and human-readable reports.
 * It never changes stored severity, resolution status or the original payload.
 */
export interface SuspiciousQueryAlert {
  event_type?: string;
  alert_type?: string;
  summary?: string;
  description?: string;
  details?: unknown;
  source?: unknown;
  domain?: string;
}

type Language = 'es' | 'en';
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const languageOf = (language: string): Language => language.startsWith('en') ? 'en' : 'es';

export const SUSPICIOUS_QUERY_COPY = {
  es: 'Una petición ha coincidido con una regla de detección de patrones sospechosos. Esta coincidencia no confirma por sí sola la intención de quien la envió, una vulnerabilidad explotable ni que se haya ejecutado código. Revisa la petición y los registros antes de decidir una mitigación.',
  en: 'A request matched a suspicious-pattern detection rule. This match alone does not confirm the sender’s intent, an exploitable vulnerability or code execution. Review the request and logs before deciding on mitigation.',
};

export function isSuspiciousQueryType(type: string | undefined): boolean {
  return ['suspicious_query', 'suspicious_query_alert', 'suspicious_query_detected', 'suspicious_queries'].includes(type || '');
}

export function classifySuspiciousQuery(alert: SuspiciousQueryAlert): string {
  const details = record(alert.details);
  // The evidence fields are separate from the narrative text. Never classify a
  // disclaimer such as "does not confirm code execution" as an RCE detection.
  if (details.evidence_level === 'pattern_only' && details.detection_kind === 'ambiguous_template') {
    return 'suspicious_query.ambiguous_template';
  }
  const category = text(details.detection_kind || details.attack_type || details.attackType).toLowerCase().replace(/[ _-]+/g, ' ');
  if (category.includes('sql')) return 'suspicious_query.sql_injection';
  if (category.includes('xss') || category.includes('cross site scripting')) return 'suspicious_query.xss';
  if (['code execution', 'command injection', 'rce'].includes(category)) return 'suspicious_query.rce';
  if (category.includes('file inclusion') || ['lfi', 'rfi'].includes(category)) return 'suspicious_query.lfi_rfi';
  if (category.includes('path traversal') || category.includes('directory traversal')) return 'suspicious_query.path_traversal';
  // Older producers may only carry the matched payload/narrative. Preserve
  // those report categories, but do not reinterpret evidence fields from prose.
  if (!details.evidence_level && !details.detection_kind) {
    const content = [alert.summary, alert.description, details.payload, details.query, details.pattern, details.rule, details.match,
      typeof alert.details === 'string' ? alert.details : JSON.stringify(details)].join(' ').toLowerCase();
    if (/\b(sql|sqli|union\s+select|drop\s+table|or\s+1\s*=\s*1|select\s+.*\s+from)\b/.test(content)) return 'suspicious_query.sql_injection';
    if (/\b(xss|cross[- ]?site|<script|javascript:|onerror|onload)\b/.test(content)) return 'suspicious_query.xss';
    if (/\b(rce|command[- ]?injection|exec\(|system\(|passthru|shell_exec|eval\()\b/.test(content)) return 'suspicious_query.rce';
    if (/\b(lfi|rfi|file[- ]?inclusion|include\(|require\()\b/.test(content)) return 'suspicious_query.lfi_rfi';
    if (/(\.\.\/)|(path[- ]?traversal|directory[- ]?traversal|etc\/passwd|\.\.\\)/.test(content)) return 'suspicious_query.path_traversal';
  }
  return 'suspicious_query.generic';
}

const CATEGORY_LABELS: Record<string, Record<Language, string>> = {
  'suspicious_query.ambiguous_template': { es: 'Plantilla sin resolver detectada', en: 'Unresolved template detected' },
  'suspicious_query.sql_injection': { es: 'Patrón compatible con inyección SQL', en: 'Pattern consistent with SQL injection' },
  'suspicious_query.xss': { es: 'Patrón compatible con XSS', en: 'Pattern consistent with XSS' },
  'suspicious_query.rce': { es: 'Patrón compatible con ejecución de código', en: 'Pattern consistent with code execution' },
  'suspicious_query.lfi_rfi': { es: 'Patrón compatible con inclusión de archivos', en: 'Pattern consistent with file inclusion' },
  'suspicious_query.path_traversal': { es: 'Patrón compatible con travesía de rutas', en: 'Pattern consistent with path traversal' },
  'suspicious_query.generic': { es: 'Patrón sospechoso detectado', en: 'Suspicious pattern detected' },
};

export function suspiciousQueryTitle(alert: SuspiciousQueryAlert, language = 'es'): string {
  return CATEGORY_LABELS[classifySuspiciousQuery(alert)][languageOf(language)];
}

export function suspiciousQueryCategoryTitle(category: string, language = 'es'): string | undefined {
  return CATEGORY_LABELS[category]?.[languageOf(language)];
}

function httpStatus(details: Record<string, unknown>): number | null {
  for (const value of [details.status_code, details.response_code, details.http_status]) {
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d{3}$/.test(value))) continue;
    const code = Number(value);
    if (Number.isInteger(code) && code >= 100 && code <= 599) return code;
  }
  return null;
}

export function buildSuspiciousQueryDescription(alert: SuspiciousQueryAlert, language = 'es'): string {
  const lang = languageOf(language);
  const pick = (es: string, en: string) => lang === 'en' ? en : es;
  const details = record(alert.details);
  const source = record(alert.source);
  const ambiguous = classifySuspiciousQuery(alert) === 'suspicious_query.ambiguous_template';
  const parts = [ambiguous ? pick(
    'La petición contiene una plantilla sin resolver, como ${nombre}. Este patrón puede aparecer cuando un rastreador solicita literalmente una cadena extraída de JavaScript. La coincidencia por sí sola no demuestra una intención maliciosa ni ejecución de código.',
    'The request contains an unresolved template, such as ${name}. This pattern can occur when a crawler requests a literal string extracted from JavaScript. The match alone does not establish malicious intent or code execution.'
  ) : SUSPICIOUS_QUERY_COPY[lang]];

  const classification = text(details.attack_type || details.attackType || details.attack);
  if (classification && !ambiguous) parts.push(pick(
    `Clasificación registrada por el detector: ${classification}. Describe la regla coincidente, no un resultado confirmado.`,
    `Classification recorded by the detector: ${classification}. It describes the matching rule, not a confirmed outcome.`
  ));
  const path = text(details.request_uri || details.requestUri || details.path || source.path || source.request_uri);
  const method = text(details.request_method || details.method || source.method);
  if (path) parts.push(pick(`Ruta solicitada: ${path}`, `Requested path: ${path}`));
  if (method) parts.push(pick(`Método registrado: ${method}`, `Recorded method: ${method}`));
  const patterns = details.suspicious_patterns || details.suspiciousPatterns || details.patterns;
  if (Array.isArray(patterns) && patterns.length) parts.push(pick(
    `Coincidencias registradas: ${patterns.length}.`, `Recorded matches: ${patterns.length}.`
  ));
  const ip = text(details.ip_address || details.ip || source.ip || source.ip_address);
  if (ip) parts.push(pick(`IP de origen registrada: ${ip}`, `Recorded source IP: ${ip}`));
  const ua = text(details.user_agent || details.userAgent || source.ua || source.user_agent);
  if (ua) parts.push(pick(
    `Agente declarado: ${ua}. Esta cabecera no verifica la identidad ni la intención de quien envió la petición.`,
    `Declared user agent: ${ua}. This header does not verify the request sender’s identity or intent.`
  ));

  const code = httpStatus(details);
  if (code === 404) parts.push(pick(
    'Respuesta registrada: HTTP 404 (recurso no encontrado). Ese código no demuestra por sí solo que no hubiera otros efectos ni confirma un bloqueo de seguridad.',
    'Recorded response: HTTP 404 (resource not found). This status alone does not establish the absence of other effects or confirm a security block.'
  ));
  else if (code !== null) parts.push(pick(
    `Respuesta registrada: HTTP ${code}. El código HTTP por sí solo no confirma una explotación ni su resultado.`,
    `Recorded response: HTTP ${code}. The HTTP status alone does not confirm exploitation or its outcome.`
  ));
  else parts.push(pick('Esta alerta no incluye un código de respuesta HTTP final válido.', 'This alert does not include a valid final HTTP response status.'));

  // A resolved alert is a workflow decision, and generic success flags can
  // describe delivery/processing. Neither is evidence of exploitation.
  if (details.blocked === true || details.was_blocked === true) parts.push(pick(
    'La alerta registra un bloqueo de la petición. Esto no confirma la ausencia de otros efectos.',
    'The alert records that the request was blocked. This does not establish the absence of other effects.'
  ));
  else if (details.mitigated === true) parts.push(pick(
    'La alerta registra una mitigación, sin precisar si se bloqueó esta petición.',
    'The alert records mitigation, without specifying whether this request was blocked.'
  ));
  parts.push(pick(
    'Resultado de la posible explotación: no determinado con estos datos. Revisa los registros y el contexto antes de cerrar la investigación o aplicar bloqueos.',
    'Outcome of possible exploitation: not determined by this data. Review logs and context before closing the investigation or applying blocks.'
  ));
  return parts.join('\n\n');
}

/** Compact copy for narrow report columns; technical values remain in the payload. */
export function buildSuspiciousQueryReportDescription(alert: SuspiciousQueryAlert, language = 'es'): string {
  const lang = languageOf(language);
  const pick = (es: string, en: string) => lang === 'en' ? en : es;
  const details = record(alert.details);
  const parts = [classifySuspiciousQuery(alert) === 'suspicious_query.ambiguous_template' ? pick(
    'Plantilla sin resolver; no acredita intención maliciosa ni ejecución.',
    'Unresolved template; no proof of malicious intent or code execution.'
  ) : pick(
    'Patrón sospechoso; no acredita explotación.',
    'Suspicious pattern; no proof of exploitation.'
  )];
  const code = httpStatus(details);
  if (code === 404) parts.push(pick(
    'HTTP 404: recurso no encontrado; no descarta otros efectos.',
    'HTTP 404: resource not found; does not rule out other effects.'
  ));
  else if (code !== null) parts.push(pick(`HTTP ${code} registrado.`, `HTTP ${code} recorded.`));
  if (details.blocked === true || details.was_blocked === true) parts.push(pick(
    'Bloqueo de la petición registrado.',
    'Request block recorded.'
  ));
  else if (details.mitigated === true) parts.push(pick(
    'Mitigación registrada; bloqueo sin confirmar.',
    'Mitigation recorded; request block unconfirmed.'
  ));
  parts.push(pick('Resultado de explotación: desconocido.', 'Exploitation outcome: unknown.'));
  return parts.join(' ');
}

/** Presentation copy only; raw CSV/JSON exports retain the original evidence. */
export function withSuspiciousQueryPresentation<T extends SuspiciousQueryAlert>(alert: T, language = 'es'): T {
  if (!isSuspiciousQueryType(alert.event_type || alert.alert_type)) return alert;
  // summary is editable by the analyst: retain both custom titles and the
  // original detector title; taxonomy and explanatory copy carry the nuance.
  return { ...alert, summary: text(alert.summary).trim() ? alert.summary : suspiciousQueryTitle(alert, language), description: buildSuspiciousQueryReportDescription(alert, language) };
}
