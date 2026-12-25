import { useAreAppsKnown, useOpenPackages } from '@tinycld/core/client/internal/lib/closed-packages'
import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import { useFormHosts } from '@tinycld/core/client/lib/forms/use-form-hosts'

const packageOf = (host: FormHost) => host.package

/** The hosts for a list: not those of an app that is off or whose terms are not accepted. */
export function useOpenFormHosts() {
    const { hosts, isReady, isFailed, retry } = useFormHosts()
    const open = useOpenPackages(hosts, packageOf)
    const areAppsKnown = useAreAppsKnown()
    return { hosts: open, isReady: isReady && areAppsKnown, isFailed, retry }
}
