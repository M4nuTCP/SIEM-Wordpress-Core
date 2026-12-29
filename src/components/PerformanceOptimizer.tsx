import { useEffect } from 'react';

const PerformanceOptimizer = () => {
  useEffect(() => {
    // Preconnect to the configured Supabase project (if any)
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    if (supabaseUrl) {
      const link = document.createElement('link');
      link.rel = 'preconnect';
      link.href = supabaseUrl;
      document.head.appendChild(link);
    }

    // Service Worker registration - only in production
    if ('serviceWorker' in navigator && import.meta.env.PROD) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js')
          .then((registration) => {
            setInterval(() => { registration.update(); }, 60 * 60 * 1000);
          })
          .catch((error) => {
            console.error('Service Worker registration failed:', error);
          });
      });
    }
  }, []);

  return null;
};

export default PerformanceOptimizer;
