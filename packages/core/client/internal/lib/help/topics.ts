import type { ClientPackageEntry, PackageHelpTopic } from 'ferrobase:packages'
import { type HelpValues, searchHelpTopics, visibleHelpTopics } from '@ferrobase/client/packages'
import { getCoreConfigOptional } from '@tinycld/core/client/lib/core-config'
import type { HelpGroup, HelpTopic, HelpTopicId } from '@tinycld/core/client/lib/help/types'

// The build makes each id from the name of the package and the name of the file
const hasTopicId = (topic: PackageHelpTopic): topic is HelpTopic => topic.id.includes(':')

/** The name of a package for the user. */
export const labelOf = ({ name, nav }: ClientPackageEntry): string =>
    name === 'core' ? (getCoreConfigOptional()?.brandName ?? 'TinyCld') : (nav?.label ?? name)

/**
 * The topics that this user can read, by package: core first, then by name. It is the one filter of the help, so the list
 * of the topics, a link to a topic and the search never disagree. A topic is left out when its `hiddenWhen` is true in
 * `conditions`, and with each topic of a package in `closed`: it would explain a screen that the user cannot open.
 */
export function visibleGroups(
    packages: readonly ClientPackageEntry[],
    conditions: HelpValues['conditions'],
    closed: ReadonlySet<string>
): readonly HelpGroup[] {
    const groups = packages
        .filter(({ name }) => !closed.has(name))
        .map(entry => ({
            name: entry.name,
            label: labelOf(entry),
            topics: visibleHelpTopics(entry.help, conditions).filter(hasTopicId),
        }))
        .filter(({ topics }) => topics.length > 0)
    // The list of the build is in the order of the names
    const isCore = ({ name }: HelpGroup) => name === 'core'
    return [...groups.filter(isCore), ...groups.filter(group => !isCore(group))]
}

export const topicsOf = (groups: readonly HelpGroup[]): readonly HelpTopic[] =>
    groups.flatMap(({ topics }) => topics)

export const findTopic = (groups: readonly HelpGroup[], id: HelpTopicId | null): HelpTopic | null =>
    topicsOf(groups).find(topic => topic.id === id) ?? null

/** The topics that have each word of `query`, the best first, or all topics for no word. `bodies` has the loaded ones. */
export const searchTopics = (
    groups: readonly HelpGroup[],
    query: string,
    bodies: ReadonlyMap<string, string>
): readonly HelpTopic[] =>
    searchHelpTopics(topicsOf(groups), query, bodies)
        .map(({ topic }) => topic)
        .filter(hasTopicId)
