// Service worker: lets the app be installed and opens it fast. Only the app's own files are kept;
// customer data always comes live from Firebase and is never stored here.
const CACHE = 'optical-crm-v2';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/manifest.webmanifest', '/icons/icon-192.png'])));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Firebase, fonts and anything else on another site go straight to the network.
  if (url.origin !== self.location.origin || url.pathname.startsWith('/__/')) return;

  // Pages: always try the newest version first, so a deploy shows up at once; the saved copy is
  // only for when there is no internet.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          // Only the app itself is the offline copy; plain pages such as /privacy.html are not.
          if (res.ok && !url.pathname.endsWith('.html')) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('/', copy));
          }
          return res;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  // Built files have a content hash in their name, so a saved copy never goes stale.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    e.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          // Past the browser's own cache, which may hold a wrong answer saved during an update.
          fetch(req, { cache: 'reload' }).then((res) => {
            // A web page here means the file is not on the site; never keep that as the file.
            if (res.ok && !(res.headers.get('content-type') || '').includes('text/html')) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
});
