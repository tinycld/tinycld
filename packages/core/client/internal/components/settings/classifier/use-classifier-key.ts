import { useServerSettings } from '@tinycld/core/client/internal/components/settings/server-settings/use-server-settings'
import type { ServerField } from '@tinycld/core/client/internal/lib/operator/server-form'
import { holdsGroup } from '@tinycld/core/client/internal/lib/operator/setting-state'
import { useOperatorGroups } from '@tinycld/core/client/internal/lib/operator/use-operator'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

export const CLASSIFIER_KEY_FIELDS: readonly ServerField[] = [
    {
        name: 'secret',
        key: 'pkg.core.classifierApiKey',
        label: 'Key',
        kind: 'secret',
        rule: z.string(),
    },
]

/**
 * How this user can give the server its key: with the inputs of the app, not at all because the server takes no change
 * of it, or with the command, which needs no right in the app. Undefined while that is not known.
 */
export function useClassifierKey() {
    const held = useOperatorGroups()
    const isAllowed = holdsGroup(held.groups, 'secrets:pkg.core')
    const { entries, readAt, isError } = useServerSettings({ isEnabled: isAllowed })
    const entry = entries?.find(({ key }) => key === CLASSIFIER_KEY_FIELDS[0]?.key)
    const command = { way: 'command' as const }
    if (!held.isKnown) return held.isError ? command : { way: undefined }
    if (!isAllowed) return command
    if (entries === undefined) return isError ? command : { way: undefined }
    if (entry === undefined) return command
    return { way: entry.writable ? ('form' as const) : ('fixed' as const), entries, readAt }
}
