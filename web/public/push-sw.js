/* Web Push handlers, imported into the Workbox-generated service worker. */
self.addEventListener('push', (event) => {
  let data = { title: 'Krikbuzz Live', body: 'Something happened in the match', url: '/match/demo', tag: 'krikbuzz' }
  try {
    data = { ...data, ...event.data.json() }
  } catch (e) {}
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      renotify: true,
      icon: '/pwa-192.png',
      badge: '/pwa-192.png',
      vibrate: [90, 50, 140],
      data: { url: data.url },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const c of clients) if ('focus' in c && c.url.includes(url)) return c.focus()
      return self.clients.openWindow(url)
    }),
  )
})

// Pages come from the network first, so a new release shows on the next visit instead of the one after.
// If the network is down, slow (3 s) or the server is mid-deploy (5xx), use the saved page; it lives in the
// same cache as the scripts and styles it needs, so the two always match.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.mode !== 'navigate' || url.pathname.startsWith('/api/')) return
  event.respondWith(page(event.request))
})

async function page(request) {
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('slow')), 3000))
  const fresh = await Promise.race([fetch(request), timeout]).catch(() => null)
  if (fresh && fresh.status < 500) return fresh
  return (await caches.match('/index.html', { ignoreSearch: true })) ?? fresh ?? Response.error()
}
