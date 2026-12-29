import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "localhost",
    port: 8080,
  },
  plugins: [
    react(),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Add hash to filenames for cache busting
        assetFileNames: 'assets/[name].[hash][extname]',
        chunkFileNames: 'assets/[name].[hash].js',
        entryFileNames: 'assets/[name].[hash].js',
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          'ui-vendor': ['@radix-ui/react-dialog', '@radix-ui/react-dropdown-menu', '@radix-ui/react-accordion', '@radix-ui/react-alert-dialog'],
          'charts': ['recharts'],
          'supabase': ['@supabase/supabase-js'],
          // Librerías pesadas fuera del bundle inicial (index) para bajar del
          // límite de 1000 kB y mejorar el cacheado (cambian poco).
          'pdf-vendor': ['jspdf', 'pdf-lib', 'html2canvas'],
          'form-vendor': ['react-hook-form', '@hookform/resolvers', 'zod'],
          'i18n-vendor': ['i18next', 'react-i18next', 'i18next-browser-languagedetector'],
          'date-vendor': ['date-fns'],
          'icons-vendor': ['@phosphor-icons/react'],
          'markdown-vendor': ['react-markdown', 'remark-gfm', 'remark-breaks'],
          'query-vendor': ['@tanstack/react-query'],
        }
      }
    },
    chunkSizeWarningLimit: 1000
  }
}));
