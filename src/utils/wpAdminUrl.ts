// Construye URLs absolutas hacia el wp-admin de un dominio registrado en el
// panel. Los dominios guardados pueden venir con o sin protocolo
// (`https://site.example`, `site.example`) e incluso con subdirectorio
// (`http://localhost:8890/wordpress`), en cuyo caso wp-admin cuelga del path
// completo. Si no hay protocolo se asume https://.
export function wpAdminUrl(domain: string, path: string): string {
  const trimmed = domain.trim();
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const base = withProtocol.replace(/\/+$/, '');
  const cleanPath = path.replace(/^\/+/, '');
  return `${base}/wp-admin/${cleanPath}`;
}
