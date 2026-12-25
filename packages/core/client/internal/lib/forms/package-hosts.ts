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

function parsed(input: FormHostDefInput, name: string) {
    const result = hostDefSchema.safeParse(input)
    if (result.success) return [result.data]
    log.error(CONTEXT, new Error('A form host is not valid'), {
        package: name,
        key: input?.key,
        issues: result.error.issues.slice(0, 3),
    })
    return []
}

async function hostsOf(entry: FormHostEntry, packageName: string): Promise<FormHost[]> {
    try {
        const contribution = await contributionOf(entry)
        const ui = uiOf(contribution)
        return contribution.hosts
            .flatMap(input => parsed(input, entry.package))
            .map(host => ({ ...host, package: entry.package, packageName, ui }))
    } catch (error) {
        // The query tries again, and also when the network comes back
        if (isChunkLoadError(error)) throw error
        log.error(CONTEXT, error, { package: entry.package })
        return []
    }
}

/**
 * The hosts of core, then those of the packages in the order of their entries. A host that the schema refuses, and one
 * whose key another host has already, is left out. The server refuses both when it loads.
 */
export async function formHostsOf(
    entries: readonly FormHostEntry[],
    packageNameOf: (name: string) => string
): Promise<FormHost[]> {
    const given = await Promise.all(
        entries.map(entry => hostsOf(entry, packageNameOf(entry.package)))
    )
    const byKey = new Map(coreFormHosts.map(host => [host.key, host]))
    for (const host of given.flat()) {
        if (byKey.has(host.key)) {
            log.error(CONTEXT, new Error('A form host is provided twice'), {
                package: host.package,
                key: host.key,
            })
        } else byKey.set(host.key, host)
    }
    return [...byKey.values()]
}
