import { cn } from '@/lib/utils';

// Logos de las webs ficticias de la demo (public/demo/logos). Nada de logos
// de empresas reales ni peticiones externas.
export const DEMO_LOGOS: Record<string, string> = {
  'agency.example': '/demo/logos/agency.svg',
  'company.example': '/demo/logos/company.svg',
  'shop.example': '/demo/logos/shop.svg',
  'blog.example': '/demo/logos/blog.svg',
  'promo.example': '/demo/logos/promo.svg',
};

interface DemoFaviconProps {
  domain: string;
  /** Lado en píxeles del favicon (cuadrado). */
  size?: number;
  className?: string;
}

/** Favicon de un dominio demo; para dominios desconocidos cae a iniciales. */
export function DemoFavicon({ domain, size = 20, className }: DemoFaviconProps) {
  const src = DEMO_LOGOS[domain];
  if (!src) {
    const initials = domain.replace(/^www\./, '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || '??';
    return (
      <span
        className={cn('inline-flex shrink-0 items-center justify-center rounded bg-muted font-semibold text-muted-foreground', className)}
        style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.42)) }}
      >
        {initials}
      </span>
    );
  }
  return (
    <img
      src={src}
      width={size}
      height={size}
      alt=""
      aria-hidden
      className={cn('shrink-0', className)}
      style={{ width: size, height: size }}
    />
  );
}

export default DemoFavicon;
