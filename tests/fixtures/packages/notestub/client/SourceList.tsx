import { PressableLink } from '@tinycld/core/client/components/PressableLink'
import { usePackageEventSources } from '@tinycld/core/client/lib/event-sources/registry'
import type {
    EventSourceModule,
    RegisteredEventSource,
} from '@tinycld/core/client/lib/event-sources/types'
import { useEventSourceModule } from '@tinycld/core/client/lib/event-sources/use-event-source-module'
import type { Href } from 'one'
import { Text, View } from 'react-native'

const HOST = 'notestub'
const RANGE = { start: new Date(2026, 0, 1), end: new Date(2026, 0, 2) }

function Items({ module }: { module: EventSourceModule }) {
    const { items } = module.useEventSource(RANGE)
    return items.map(item => (
        <PressableLink key={item.id} href={item.href as Href}>
            <Text className="text-primary">{item.title}</Text>
        </PressableLink>
    ))
}

function Source({ source }: { source: RegisteredEventSource }) {
    const module = useEventSourceModule(HOST, source.key)
    if (module === null) return null
    return (
        <View className="flex-row gap-2" testID="notestub-source">
            <Text className="text-foreground">{source.label}</Text>
            <Items module={module} />
        </View>
    )
}

/** What the packages give to this one, as the grid of a host shows it. */
export function SourceList() {
    const sources = usePackageEventSources(HOST)
    return (
        <View>
            {sources.map(source => (
                <Source key={source.key} source={source} />
            ))}
        </View>
    )
}
