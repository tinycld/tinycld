// What a package does with the forms of core. It reaches no `ferrobase:server`: a function that needs the database
// takes it from the caller. The checks of core on each saved form are in `server/internal/forms/`.

export { bindFormHost, type FormHostRegistry } from '@tinycld/core/server/internal/forms/bind-host'
export { hostRowProblem } from '@tinycld/core/server/internal/forms/check-record'
export { ensureDefaultForm } from '@tinycld/core/server/internal/forms/default-form'
export { type HostFile, hostRecordFiles } from '@tinycld/core/server/internal/forms/host-files'
export type { HostHookDeps } from '@tinycld/core/server/internal/forms/host-hooks'
export { provideFormHost } from '@tinycld/core/server/internal/forms/hosts'
export {
    type PublicForm,
    publicFormDefinition,
} from '@tinycld/core/server/internal/forms/public-definition'
