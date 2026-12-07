// A copy of normalizeLegacyAppPath (core/lib/org-routes.ts): this file is
// served as-is, so it cannot import it. A notification sent before the app
// routes moved under /a keeps its old URL; this moves it under the prefix.
// core/tests/unit/notification-href.test.ts checks the two answer alike.
const APP_PREFIX = '/a'
const LEGACY_APP_SEGMENTS = [
    'accept-invite',
    'reset-password',
    'connect',
    'setup',
    'settings',
    'help',
]

function normalizeLegacyAppPath(path) {
    if (!path.startsWith('/') || path === APP_PREFIX || path.startsWith(`${APP_PREFIX}/`)) {
        return path
    }
    const segment = path.slice(1).split(/[/?]/, 1)[0]
    return LEGACY_APP_SEGMENTS.includes(segment) ? `${APP_PREFIX}${path}` : path
}

self.addEventListener('push', event => {
    if (!event.data) return

    const data = event.data.json()
    const options = {
        body: data.body || '',
        icon: '/app-icon.png',
        tag: data.tag || undefined,
        data: { url: data.url || '/' },
    }

    event.waitUntil(self.registration.showNotification(data.title || 'TinyCld', options))
})

self.addEventListener('notificationclick', event => {
    event.notification.close()

    const url = normalizeLegacyAppPath(event.notification.data?.url || '/')

    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windowClients => {
            for (const client of windowClients) {
                if (client.url.includes(url) && 'focus' in client) {
                    return client.focus()
                }
            }
            return clients.openWindow(url)
        })
    )
})
