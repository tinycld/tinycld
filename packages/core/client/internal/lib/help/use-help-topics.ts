import { useClosedPackages } from '@tinycld/core/client/internal/lib/closed-packages'
import { findTopic, labelOf, visibleGroups } from '@tinycld/core/client/internal/lib/help/topics'
import { useHelpValues } from '@tinycld/core/client/internal/lib/help/use-help-values'
import type { HelpGroup, HelpTopic, HelpTopicId } from '@tinycld/core/client/lib/help/types'
import { usePackages } from '@tinycld/core/client/lib/packages'
import { useMemo } from 'react'

/**
 * The topics that this user can read, by package. A package with no such topic has no group, and a closed one has none
 * too: nobody can open its screens.
 */
export function useHelpGroups(): readonly HelpGroup[] {
    const packages = usePackages()
    const closed = useClosedPackages()
    const { conditions } = useHelpValues()
    return useMemo(
        () => visibleGroups(packages, conditions, closed),
        [packages, conditions, closed]
    )
}

/** Null for a package that is not installed, or that has no topic for this user. */
export function useHelpGroup(name: string): HelpGroup | null {
    return useHelpGroups().find(group => group.name === name) ?? null
}

/** The name of a package for the user. A package that is not installed keeps the name that is given. */
export function usePackageLabel(name: string): string {
    const entry = usePackages().find(item => item.name === name)
    return entry ? labelOf(entry) : name
}

/** Null for no id, and for a topic that does not exist or that is hidden, for example from an old link. */
export function useHelpTopic(id: HelpTopicId | null): HelpTopic | null {
    return findTopic(useHelpGroups(), id)
}
