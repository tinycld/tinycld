import type { OperatorGroupName } from '@ferrobase/client/operator'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { holdsGroup } from '@tinycld/core/client/internal/lib/operator/setting-state'
import { useOperatorGroups } from '@tinycld/core/client/internal/lib/operator/use-operator'
import type { ReactNode } from 'react'

interface OperatorGateProps {
    /** Each one is necessary, as for the row of the screen in `links/`. */
    groups: readonly OperatorGroupName[]
    children: ReactNode
}

/** Mounts the content of a screen of an operator function only for a user who holds its groups. */
export function OperatorGate({ groups, children }: OperatorGateProps) {
    const held = useOperatorGroups()
    if (!held.isKnown) {
        return (
            <LoadingOrFailure
                testID="operator-failure"
                what="page"
                isError={held.isError}
                onRetry={held.retry}
            />
        )
    }
    if (!groups.every(group => holdsGroup(held.groups, group))) {
        return <ListMessage text="You are not allowed to change this." />
    }
    return children
}
