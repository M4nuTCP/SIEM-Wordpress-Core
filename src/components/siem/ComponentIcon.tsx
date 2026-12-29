import { useMemo, useState } from "react";
import { Package, Palette, CircleNotch } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";

export type ComponentType = "plugin" | "theme";

interface ComponentIconProps {
  slug: string;
  name?: string;
  type: ComponentType;
  version?: string;
  size?: number;
  className?: string;
}

const buildIconUrl = (type: ComponentType, slug: string, version?: string): string | null => {
  if (!slug) return null;
  const safeSlug = encodeURIComponent(slug);
  if (type === "plugin") {
    return `https://ps.w.org/${safeSlug}/assets/icon-256x256.png`;
  }
  if (type === "theme" && version) {
    return `https://i0.wp.com/themes.svn.wordpress.org/${safeSlug}/${encodeURIComponent(version)}/screenshot.png`;
  }
  return null;
};

export function ComponentIcon({
  slug,
  name,
  type,
  version,
  size = 32,
  className,
}: ComponentIconProps) {
  const url = useMemo(() => buildIconUrl(type, slug, version), [type, slug, version]);
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const dimension = { width: size, height: size };
  const innerIconSize = Math.round(size * 0.5);

  if (broken || !url) {
    return (
      <div
        className={cn(
          "rounded-md flex items-center justify-center shrink-0 border border-border/40",
          type === "plugin" ? "bg-primary/10" : "bg-accent/50",
          className
        )}
        style={dimension}
        aria-label={name || slug}
      >
        {type === "plugin" ? (
          <Package className="text-primary" style={{ width: innerIconSize, height: innerIconSize }} />
        ) : (
          <Palette className="text-foreground/60" style={{ width: innerIconSize, height: innerIconSize }} />
        )}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "relative rounded-md overflow-hidden bg-background border border-border/40 shrink-0",
        className
      )}
      style={dimension}
    >
      {!loaded && (
        <div className="absolute inset-0 flex items-center justify-center bg-muted/30">
          <CircleNotch
            className="animate-spin text-muted-foreground"
            style={{ width: innerIconSize, height: innerIconSize }}
          />
        </div>
      )}
      <img
        src={url}
        alt={name || slug}
        loading="lazy"
        onLoad={() => setLoaded(true)}
        onError={() => setBroken(true)}
        style={dimension}
        className={cn(
          "object-contain transition-opacity duration-200",
          loaded ? "opacity-100" : "opacity-0"
        )}
      />
    </div>
  );
}
