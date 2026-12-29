// Service worker: solo cachea ficheros estáticos del propio dominio.
//
// Las respuestas de Supabase (alertas, sitios, perfil…) son datos de la sesión y
// no se guardan nunca: sobrevivirían al cierre de sesión en un navegador
// compartido. Al cambiar CACHE_NAME, `activate` borra las cachés con otro nombre.
const CACHE_PREFIX = 'siemwp-';
const CACHE_NAME = `${CACHE_PREFIX}v3-static`;
const urlsToCache = ["/favicon.svg"];
const STATIC_DESTINATIONS = new Set(['script', 'style', 'image', 'font', 'manifest']);

function isCacheableRequest(request) {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  // Nada que lleve credenciales explícitas ni rutas de API/funciones.
  if (request.headers.has('authorization')) return false;
  if (url.pathname.startsWith('/api/')) return false;
  return STATIC_DESTINATIONS.has(request.destination) || url.pathname.startsWith('/assets/');
}

function isCacheableResponse(response) {
  if (!response || !response.ok || response.type !== 'basic') return false;
  const cacheControl = response.headers.get('cache-control') || '';
  return !/no-store|private/i.test(cacheControl);
}

// Install service worker and skip waiting to activate immediately
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(urlsToCache))
      .then(() => self.skipWaiting()) // Force immediate activation
  );
});

// Fetch event - Network-first strategy with cache fallback, solo para estáticos.
// El resto de peticiones (navegación, Supabase, terceros) no pasa por aquí.
self.addEventListener('fetch', (event) => {
  if (!isCacheableRequest(event.request)) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (isCacheableResponse(response)) {
          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseToCache));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || Response.error()))
  );
});

// El panel pide vaciar la caché al cerrar sesión (src/utils/clearAppCaches.ts).
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SIEMWP_CLEAR_CACHES') {
    event.waitUntil(
      caches.keys().then((names) => Promise.all(
        names.filter((name) => name.startsWith(CACHE_PREFIX)).map((name) => caches.delete(name))
      ))
    );
  }
});

// Activate service worker and clean old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cacheName) => {
          if (cacheName !== CACHE_NAME) {
            return caches.delete(cacheName);
          }
        })
      );
    }).then(() => self.clients.claim()) // Take control immediately
  );
});
