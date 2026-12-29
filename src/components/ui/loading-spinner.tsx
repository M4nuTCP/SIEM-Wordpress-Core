import { cn } from "@/lib/utils";

interface LoadingSpinnerProps {
  message?: string;
  size?: "sm" | "md" | "lg";
  fullPage?: boolean;
  /** Muestra el logo de SIEM WordPress encima: para la pantalla de carga de la app. */
  brand?: boolean;
}

/**
 * Indicador de carga: una barra
 * fina indeterminada en el color primario, sin rueda, con el texto atenuado
 * debajo. Con `brand`, el logo de SIEM WordPress encima.
 */
export const LoadingSpinner = ({
  message,
  size = "md",
  fullPage = false,
  brand = false,
}: LoadingSpinnerProps) => {
  const barWidth = { sm: "w-16", md: "w-24", lg: "w-32" }[size];
  const textSize = { sm: "text-xs", md: "text-sm", lg: "text-sm" }[size];

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn("flex flex-col items-center justify-center gap-4 py-12", fullPage && "min-h-[60vh]")}
    >
      {brand && (
        <>
          <img src="/logo.svg" alt="" className="h-7 w-auto dark:hidden" />
          <img src="/logo-white.svg" alt="" className="hidden h-7 w-auto dark:block" />
        </>
      )}
      <div className={cn("relative h-0.5 overflow-hidden rounded-full bg-border", barWidth)}>
        <span className="absolute inset-y-0 left-0 w-2/5 rounded-full bg-primary animate-loading-bar motion-reduce:animate-none motion-reduce:left-[30%]" />
      </div>
      {message ? (
        <p className={cn(textSize, "text-muted-foreground")}>{message}</p>
      ) : (
        <span className="sr-only">Loading</span>
      )}
    </div>
  );
};
