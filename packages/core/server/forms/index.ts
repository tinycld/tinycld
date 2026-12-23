// What a package does with the forms of core. It reaches no `ferrobase:server`: a function that needs the database
// takes it from the caller. The checks of core on each saved form are in `server/internal/forms/`.
export { ensureDefaultForm } from '@tinycld/core/server/internal/forms/default-form'
export { provideFormHost } from '@tinycld/core/server/internal/forms/hosts'
