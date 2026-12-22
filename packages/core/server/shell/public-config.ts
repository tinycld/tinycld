import { routes } from 'ferrobase:server'

// The native app asks this before it lets in an address that a user typed. It names what the sign-in page may show, and
// never a row, so each origin can read it.
routes.get(
    '/public-config',
    () =>
        Response.json({ product: 'tinycld' }, { headers: { 'Access-Control-Allow-Origin': '*' } }),
    { public: true }
)
