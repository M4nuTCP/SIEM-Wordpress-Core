/** Public documentation of the project. */
export const DOCS_URL = 'https://m4nutcp.github.io/SIEM-Wordpress-DOCS';

/** Page of the documentation in the language of the panel, e.g. docsPage('alerts', 'es'). */
export const docsPage = (page: string, language: string): string =>
  `${DOCS_URL}/${language.startsWith('es') ? 'es/' : ''}${page.replace(/\/index$/, '')}/`;
