import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import type { FormHostContribution, FormHostUi } from '@tinycld/core/client/lib/forms/host-ui'
import { log } from '@tinycld/core/client/lib/logger'
import { CORE_FORM_HOSTS } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import {
    type FormHostDefInput,
    hostDefListSchema,
    hostDefSchema,
} from '@tinycld/core/shared/lib/forms/host'
import { isChunkLoadError } from 'one'

const CONTEXT = 'core.formHosts'

const NO_UI: Promise<FormHostUi> = Promise.resolve({ components: {} })

export const coreFormHosts: readonly FormHost[] = hostDefListSchema
    .parse(CORE_FORM_HOSTS)
    .map(host => ({ ...host, package: 'core', packageName: 'Core', ui: () => NO_UI }))

/** An entry of the slot `core.formHosts`. */
export interface FormHostEntry {
    package: string
    load: () => Promise<{ default: FormHostContribution }>
}

/** One load for all hosts of a package. A failed one is not kept, so the next form tries again. */
function uiOf({ ui }: FormHostContribution) {
    let loaded: Promise<FormHostUi> | undefined
    return () => {
        loaded ??= ui().then(
            module => module.default,
            error => {
                loaded = undefined
                throw error
            }
        )
        return loaded
    }
}

// The type check of a package can be skipped, so the value can have any form
async function contributionOf(entry: FormHostEntry): Promise<FormHostContribution> {
    const given: Partial<FormHostContribution> | undefined = (await entry.load()).default
    const { hosts, ui } = given ?? {}
    if (!Array.isArray(hosts) || typeof ui !== 'function') {
        throw new Error('The entry of a package gives no form hosts')
    }
    return { hosts, ui }
}

function refuse(why: string, name: string, key: unknown, issues?: unknown) {
    log.error(CONTEXT, new Error(why), { package: name, key, issues })
    return []
}

function parsed(input: FormHostDefInput, name: string) {
    const result = hostDefSchema.safeParse(input)
    if (!result.success) {
        const issues = result.error.issues.slice(0, 3)
        return refuse('A form host is not valid', name, input?.key, issues)
    }
    // Stored forms name their host by its key, so no package can take that of core or of another package
    if (!result.data.key.startsWith(`${name}:`)) {
        return refuse('A form host has the key of another package', name, result.data.key)
    }
    return [result.data]
}

/** `null` when a file of the package did not come, which a later call can get. */
async function hostsOf(entry: FormHostEntry, packageName: string): Promise<FormHost[] | null> {
    try {
        const contribution = await contributionOf(entry)
        const ui = uiOf(contribution)
        return contribution.hosts
            .flatMap(input => parsed(input, entry.package))
            .map(host => ({ ...host, package: entry.package, packageName, ui }))
    } catch (error) {
        if (isChunkLoadError(error)) {
            const extra = { package: entry.package }
            log.warn(CONTEXT, 'The form hosts of a package did not load', extra)
            return null
        }
        log.error(CONTEXT, error, { package: entry.package })
        return []
    }
}

export interface LoadedFormHosts {
    hosts: readonly FormHost[]
    /** The hosts of at least one package are not there, because a file did not come. */
    isFailed: boolean
}

/**
 * The hosts of core, then those of the packages in the order of their entries. A host that the schema refuses, one with
 * a key that has not the prefix of its package, and one whose key another host of the package has, is left out.
 */
export async function formHostsOf(
    entries: readonly FormHostEntry[],
    packageNameOf: (name: string) => string
): Promise<LoadedFormHosts> {
    const given = await Promise.all(
        entries.map(entry => hostsOf(entry, packageNameOf(entry.package)))
    )
    const byKey = new Map(coreFormHosts.map(host => [host.key, host]))
    for (const host of given.flatMap(hosts => hosts ?? [])) {
        if (byKey.has(host.key)) refuse('A form host is provided twice', host.package, host.key)
        else byKey.set(host.key, host)
    }
    return { hosts: [...byKey.values()], isFailed: given.includes(null) }
}
