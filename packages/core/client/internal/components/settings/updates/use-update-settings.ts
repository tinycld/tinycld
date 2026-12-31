import { useServerSettings } from '@tinycld/core/client/internal/components/settings/server-settings/use-server-settings'
import { updateSettingsOf } from '@tinycld/core/client/internal/lib/operator/update-window'

/** The settings of the automatic updates, for the screen of the settings and for the question of the setup. */
export function useUpdateSettings(options: { isEnabled?: boolean } = {}) {
    const { entries, readAt, isError, retry } = useServerSettings(options)
    return {
        settings: entries === undefined ? undefined : updateSettingsOf(entries),
        readAt,
        isError,
        retry,
    }
}
