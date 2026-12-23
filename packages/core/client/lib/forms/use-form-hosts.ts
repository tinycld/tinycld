import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import type { FormHostUi } from '@tinycld/core/client/lib/forms/host-ui'
import { CORE_FORM_HOSTS } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import { hostDefListSchema } from '@tinycld/core/shared/lib/forms/host'

export type { FormHost }

const NO_UI: Promise<FormHostUi> = Promise.resolve({ components: {} })

// Only the hosts of core. A package brings its hosts when a client can import its modules (G32).
const formHosts: readonly FormHost[] = hostDefListSchema
    .parse(CORE_FORM_HOSTS)
    .map(host => ({ ...host, package: 'core', packageName: 'Core', ui: () => NO_UI }))

export function useFormHosts() {
    return formHosts
}

export function useFormHost(key: string | undefined): FormHost | undefined {
    return formHosts.find(host => host.key === key)
}
