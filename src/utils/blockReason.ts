// Block reasons are stored as text. The server writes them in English now; older
// rows can hold the Spanish text, so both have to be recognised.
const AUTOMATIC_BLOCK_REASON =
  /\[plugin:automatic\]|auto[_ -]?block|automatic(ally)? (block|mitigation)|(bloque\w+|mitigaci[oó]n) autom[aá]tic|^(automatic|autom[aá]tico)$/i;

export const isAutomaticBlockReason = (reason: unknown): boolean =>
  typeof reason === 'string' && AUTOMATIC_BLOCK_REASON.test(reason.trim());
