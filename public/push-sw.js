// Loaded by the service worker: shows messages from Lara's server, even when the app is closed.
self.addEventListener('push', (event) => {
  let m = {}
  try {
    m = event.data.json()
  } catch {
    // Unreadable message: still show something, phones require every push to be visible.
  }
  event.waitUntil(
    self.registration.showNotification(m.title || 'Lara', {
      body: m.body || '',
      tag: m.tag,
      icon: 'pwa-192.png',
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((open) => (open.length ? open[0].focus() : self.clients.openWindow('./#/transactions'))),
  )
})
