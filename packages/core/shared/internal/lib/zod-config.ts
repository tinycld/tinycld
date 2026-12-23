import { z } from 'zod'

// Zod makes faster parsers with `Function`. The policy of a web page refuses that, and the browser would report each try.
// Zod tries it when a schema is made, so core takes `z` from here: then this line always runs first.
z.config({ jitless: true })

export { z }
