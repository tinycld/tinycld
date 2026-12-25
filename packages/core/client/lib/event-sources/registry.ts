import { useGivenSources } from '@tinycld/core/client/internal/lib/event-sources/use-given-sources'
import type { RegisteredEventSource } from '@tinycld/core/client/lib/event-sources/types'

/**
 * The sources that the packages give to the package `target`, in their order. Mount one component for each, with
 * `key={source.key}`, and read its module there with `useEventSourceModule`.
 */
export const usePackageEventSources = (target: string): readonly RegisteredEventSource[] =>
    useGivenSources(target)
