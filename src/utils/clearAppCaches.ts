// Vacía las cachés del service worker de SIEM WordPress al cerrar sesión.
// public/sw.js solo guarda estáticos; esto garantiza que nada de lo cacheado
// sobrevive a un logout, aunque un service worker nuevo aún no se haya activado.
const CACHE_PREFIX = 'siemwp-';

export async function clearAppCaches(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'SIEMWP_CLEAR_CACHES' });
    }
    if (typeof caches === 'undefined') return;
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX)).map((name) => caches.delete(name)));
  } catch {
    // Cache Storage puede no estar disponible (modo privado, iframe): no es crítico.
  }
}
