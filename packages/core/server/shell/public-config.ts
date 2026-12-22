import { routes } from 'ferrobase:server'

// The app asks this before it lets in an address that a user typed. A page of another server asks it too, when its user
// adds this one, so each origin can read the answer. It names what the sign-in page may show, and never a row.
routes.get(
    '/public-config',
    () =>
        Response.json({ product: 'tinycld' }, { headers: { 'Access-Control-Allow-Origin': '*' } }),
    { public: true }
)
