import { CORE_FORM_HOSTS } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import {
    type FormHostDef,
    type FormHostDefInput,
    hostDefSchema,
} from '@tinycld/core/shared/lib/forms/host'

// The server makes the state of a module again for each of its runtimes, so only an import can fill the registry: a host
// that a hook or a route provides would be in one runtime and not in the next. So each package provides its hosts while
// its module loads.
const hosts = new Map<string, FormHostDef>()

// This file cannot ask the server if the load is over. But only hooks, routes and functions read the registry, and all
// run after the load, so the first read closes it. This guard is only a help: in a runtime that did not read the
// registry yet, a late call passes.
let isClosed = false

function add(input: FormHostDefInput): FormHostDef {
    const host = hostDefSchema.parse(input)
    if (hosts.has(host.key)) throw new Error(`the form host ${host.key} is provided twice`)
    hosts.set(host.key, host)
    return host
}

for (const host of CORE_FORM_HOSTS) add(host)

/** Registers the form host of a package. Call it at the top level of a module of the server code, never later. */
export function provideFormHost(input: FormHostDefInput): FormHostDef {
    if (isClosed) {
        throw new Error(
            `provideFormHost("${input.key}") after the load: call it at the top level of a module`
        )
    }
    return add(input)
}

export function formHost(key: string): FormHostDef | undefined {
    isClosed = true
    return hosts.get(key)
}

export function formHosts(): readonly FormHostDef[] {
    isClosed = true
    return [...hosts.values()]
}
