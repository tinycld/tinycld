import { slot } from 'ferrobase:packages'
import { useQuery } from '@tanstack/react-query'
import { useAreAppsKnown, useOpenPackages } from '@tinycld/core/client/internal/lib/closed-packages'
import {
    checkedNotificationTypes,
    type NotificationGroup,
    notificationGroups,
} from '@tinycld/core/client/internal/lib/notify/groups'
import { loadSlotData } from '@tinycld/core/client/internal/lib/notify/slot-loads'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'

const NONE: readonly NotificationGroup[] = []

async function loadGroups(): Promise<NotificationGroup[]> {
    const loads = slot('core.notificationTypes').map(entry =>
        loadSlotData(entry, checkedNotificationTypes)
    )
    return (await Promise.all(loads)).filter(group => group !== null)
}

const packageOf = (group: NotificationGroup) => group.package

/** The switches that the signed-in user can see, in groups. An app that is closed, or that does not load, has no group. */
export function useNotificationGroups() {
    // The files are the same for each user. A mount loads one again that failed
    const { data = NONE, isFetched } = useQuery(
        { queryKey: ['core.notificationTypes'], queryFn: loadGroups, networkMode: 'always' },
        publicQueryClient
    )
    const open = useOpenPackages(data, packageOf)
    const areAppsKnown = useAreAppsKnown()
    const role = useCurrentRole()
    return {
        groups: notificationGroups(open, role.isAdmin),
        isReady: isFetched && areAppsKnown && role.isReady,
        isError: role.isError,
        retry: role.retry,
    }
}
