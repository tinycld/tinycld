import { routes } from 'ferrobase:server'

// The native app asks this before it lets in an address that a user typed. It names what the sign-in page may show, and
// never a row.
routes.get('/public-config', () => Response.json({ product: 'tinycld' }), { public: true })
