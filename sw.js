const APP_CACHE_NAME = 'quran-app-v30';           // با هر تغییر index.html این نسخه بالا می‌رود
const IMAGE_CACHE_NAME = 'quran-cache-webp-v1';   // باید با index.html یکی باشد؛ این نام هرگز تغییر نکند
const QURAN_IMAGE_RE = /Quran\d{3}\.(?:jpg|webp)/;
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&family=Almarai:wght@400;700;800&family=Vazirmatn:wght@300;400;500;600;700&display=swap';

const urlsToCache = [
  './', './index.html', './manifest.json',
  './icons/maskable_icon_x48.png', './icons/maskable_icon_x96.png',
  './icons/maskable_icon_x192.png', './icons/maskable_icon_x512.png',
  FONT_CSS
];

const isFontUrl = u => /fonts\.googleapis|fonts\.gstatic/.test(u);
const isShell = req => req.mode === 'navigate' || /\/index\.html(?:$|\?)/.test(req.url);

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(APP_CACHE_NAME).then(cache =>
      Promise.allSettled(urlsToCache.map(u => cache.add(u)))
    )
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(names => Promise.all(names.map(n => {
      const old = (n.startsWith('quran-app-') && n !== APP_CACHE_NAME) ||
                  (n.startsWith('quran-cache-') && n !== IMAGE_CACHE_NAME) ||
                  n.startsWith('quran-image-');
      return old ? caches.delete(n) : null;
    }))).then(() => self.clients.claim())
  );
});

// ---------- پوستهٔ برنامه (HTML): شبکه‌اول تا نسخهٔ تازه زودتر به کاربر برسد ----------
// اگر شبکه کند یا قطع بود، از کش پاسخ می‌دهد و در پس‌زمینه کش را به‌روز می‌کند.
async function networkFirstShell(req) {
  const cache = await caches.open(APP_CACHE_NAME).catch(() => null);
  const net = fetch(req).then(res => {
    if (cache && res && res.ok && !res.redirected) cache.put('./index.html', res.clone()).catch(() => {});
    return res;
  }).catch(() => null);
  const cached = cache
    ? ((await cache.match('./index.html', { ignoreSearch: true })) || (await caches.match('./index.html', { ignoreSearch: true })))
    : await caches.match('./index.html', { ignoreSearch: true });
  if (!cached) return (await net) || new Response('', { status: 503, statusText: 'Offline' });
  const res = await Promise.race([net, new Promise(r => setTimeout(() => r(null), 3500))]);
  return res || cached;
}

// ---------- تصاویر قرآن ----------
// اول نسخهٔ کاملِ دانلودشده (images/QuranXXX)، بعد نسخهٔ موقتِ نمایش (images/live/…) تا
// صفحه‌های دیده‌شده دفعهٔ بعد و بدون اینترنت هم باز شوند. کلید این دو جدا است تا وضعیت
// «دانلود کامل آفلاین» اشتباه گزارش نشود.
async function pageImage(name, req) {
  try {
    const cache = await caches.open(IMAGE_CACHE_NAME);
    const hit = (await cache.match('images/' + name)) || (await cache.match('images/live/' + name));
    if (hit) return hit;
    const res = await fetch(req);
    if (res && res.ok) cache.put('images/live/' + name, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    return new Response('', { status: 503, statusText: 'Offline' });
  }
}

// ---------- فونت‌ها: کش‌اول + به‌روزرسانی در پس‌زمینه ----------
function fontResponse(req) {
  return caches.match(req).then(cached => {
    const net = fetch(req).then(res => {
      if (res && res.status === 200) {
        const copy = res.clone();
        caches.open(APP_CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
      }
      return res;
    });
    if (cached) { net.catch(() => {}); return cached; }
    return net.catch(() => new Response('', { status: 503, statusText: 'Offline' }));
  });
}

// ---------- بقیه (manifest، آیکون‌ها): Stale-While-Revalidate ----------
function staleWhileRevalidate(req) {
  return caches.match(req, { ignoreSearch: true }).then(cached => {
    const net = fetch(req).then(res => {
      if (res && res.status === 200 && res.type === 'basic') {
        const copy = res.clone();
        caches.open(APP_CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
      }
      return res;
    });
    if (cached) { net.catch(() => {}); return cached; }
    return net.catch(async () => {
      if (req.mode === 'navigate') {
        const fallback = await caches.match('./index.html');
        if (fallback) return fallback;
      }
      return new Response('', { status: 503, statusText: 'Offline' });
    });
  });
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  if (isShell(req)) { event.respondWith(networkFirstShell(req)); return; }

  const img = req.url.match(QURAN_IMAGE_RE);
  if (img) { event.respondWith(pageImage(img[0], req)); return; }

  if (isFontUrl(req.url)) { event.respondWith(fontResponse(req)); return; }

  event.respondWith(staleWhileRevalidate(req));
});
