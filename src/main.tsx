import { createRoot } from 'react-dom/client'
import './i18n';
import App from './App.tsx'
import './index.css'

// Las rutas se cargan con React.lazy: tras un deploy, un cliente con la app
// abierta puede pedir un chunk cuyo hash ya no existe en el servidor. Vite emite
// 'vite:preloadError' en ese caso; recargamos una vez para coger el build
// nuevo (guard de sessionStorage para no entrar en bucle de reloads).
window.addEventListener('vite:preloadError', (event) => {
  const key = 'siemwp-chunk-reload-at';
  const last = Number(sessionStorage.getItem(key) || 0);
  if (Date.now() - last > 10_000) {
    event.preventDefault();
    sessionStorage.setItem(key, String(Date.now()));
    window.location.reload();
  }
  // Si la recarga no lo resuelve, conservar el error de importación para
  // ErrorBoundary. Cancelarlo aquí resolvería React.lazy con undefined.
});

createRoot(document.getElementById("root")!).render(<App />);
