// One call for all that the server code of a package does with a form host, so that no hook can be left out: without
// those of the files, a client loses files, or puts those of another record in a record, and nothing tells.
import {
    type CommitContext,
    formHostHooks,
    type HostHookDeps,
    type HostHooks,
} from '@tinycld/core/server/internal/forms/host-hooks'
import { provideFormHost } from '@tinycld/core/server/internal/forms/hosts'
import type { FormHostDef, FormHostDefInput } from '@tinycld/core/shared/lib/forms/host'

/** The part of `hooks` of `ferrobase:server` that the binding uses. */
export interface FormHostRegistry {
    before(address: string, operation: 'create', run: HostHooks['create']): void
    before(address: string, operation: 'update', run: HostHooks['update']): void
    beforeCommit(address: string, run: (context: CommitContext) => Promise<void>): void
}

/**
 * Provides the form host of a package and binds its hooks. Call it at the top level of a module of the server code:
 * `bindFormHost({ hooks, reject, log }, partHost)`. It gives the host, for `hostRowProblem`.
 *
 * The `beforeCommit` hooks run in the order of their registration. So for a host with files, a `beforeCommit` hook of
 * your own that writes the record, such as a sum over its rows, comes before this call. The other order fails each such
 * write, and the log of the server says so.
 */
export function bindFormHost(
    { hooks, reject, log }: HostHookDeps & { hooks: FormHostRegistry },
    input: FormHostDefInput
): FormHostDef {
    const host = provideFormHost(input)
    const bound = formHostHooks({ reject, log }, host)
    hooks.before(host.collection, 'create', bound.create)
    hooks.before(host.collection, 'update', bound.update)
    if (host.files !== undefined) {
        hooks.beforeCommit(host.collection, bound.commit)
        hooks.beforeCommit(host.files.collection, bound.commitFiles)
    }
    return host
}
