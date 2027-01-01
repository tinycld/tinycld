import { useOperatorRead } from '@tinycld/core/client/internal/lib/operator/use-operator'

/** The settings of the server, for each screen and step that shows some of them. */
export function useServerSettings({ isEnabled = true }: { isEnabled?: boolean } = {}) {
    const { data, dataUpdatedAt, isError, refetch } = useOperatorRead(
        'settings',
        async operator => (await operator.settings()).keys,
        { isEnabled }
    )
    return { entries: data, readAt: dataUpdatedAt, isError, retry: () => void refetch() }
}
