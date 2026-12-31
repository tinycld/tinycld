import { updateSettingsOf } from '@tinycld/core/client/internal/lib/operator/update-window'
import { useOperatorRead } from '@tinycld/core/client/internal/lib/operator/use-operator'

/** The settings of the automatic updates, for the screen of the settings and for the question of the setup. */
export function useUpdateSettings({ isEnabled = true }: { isEnabled?: boolean } = {}) {
    const { data, dataUpdatedAt, isError, refetch } = useOperatorRead(
        'settings',
        async operator => {
            const { keys } = await operator.settings()
            return keys
        },
        { isEnabled }
    )
    return {
        settings: data === undefined ? undefined : updateSettingsOf(data),
        readAt: dataUpdatedAt,
        isError,
        retry: () => void refetch(),
    }
}
