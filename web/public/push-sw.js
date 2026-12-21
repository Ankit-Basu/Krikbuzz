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
