import { ThemeProvider as NextThemeProvider } from "next-themes";

interface ThemeProviderProps {
  children: React.ReactNode;
}

/** La clave del tema debe coincidir con la de public/theme-init.js, que evita el parpadeo en la carga. */
export const ThemeProvider = ({ children }: ThemeProviderProps) => (
  <NextThemeProvider
    attribute="class"
    defaultTheme="light"
    enableSystem={false}
    storageKey="siemwp-theme"
  >
    {children}
  </NextThemeProvider>
);
