import { CORE_FORM_HOSTS } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import {
    type FormHostDef,
    type FormHostDefInput,
    hostDefSchema,
} from '@tinycld/core/shared/lib/forms/host'

// A call gets a new runtime of the server or one that an earlier call used, and each runtime has a registry of its own.
// Only the load of the modules fills it the same way in each: a host that a hook or a route provides would be in one
// runtime and not in the next. So each package provides its hosts while its module loads.
const hosts = new Map<string, FormHostDef>()

// This file cannot ask the server if the load is over. But only hooks, routes and functions read the registry, and all
// run after the load, so the first read closes it, for the life of the runtime. This guard is only a help: in a runtime
// that did not read the registry yet, a late call passes.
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
    const host = add(input)
    // Else a package could take the key of core, or that of another package, whose forms are stored by it
    const [owner] = host.collection.split('/')
    if (!host.key.startsWith(`${owner}:`)) {
        hosts.delete(host.key)
        throw new Error(
            `the key of a form host of ${host.collection} starts with "${owner}:", not as in "${host.key}"`
        )
    }
    return host
}

export function formHost(key: string): FormHostDef | undefined {
    isClosed = true
    return hosts.get(key)
}

export function formHosts(): readonly FormHostDef[] {
    isClosed = true
    return [...hosts.values()]
}
