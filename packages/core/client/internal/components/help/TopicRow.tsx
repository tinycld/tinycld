import { PressableLink } from '@tinycld/core/client/components/PressableLink'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import type { HelpTopic } from '@tinycld/core/client/lib/help/types'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ChevronRight } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'

const ROW =
    'flex-row items-center gap-2 px-4 py-3.5 hover:bg-foreground/5 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-inset web:focus-visible:ring-ring'

/** A titled box with a link to the page of each topic. */
export function TopicLinks({ title, topics }: { title: string; topics: readonly HelpTopic[] }) {
    const rows = topics.map(topic => <TopicLink key={topic.id} topic={topic} />)
    return <SettingsGroup title={title}>{rows}</SettingsGroup>
}

function TopicLink({ topic }: { topic: HelpTopic }) {
    return (
        <PressableLink href={appHref(`help/${topic.id.replace(':', '/')}`)} className={ROW}>
            <RowContent topic={topic} />
        </PressableLink>
    )
}

/** A row that opens a topic in the same place: the drawer. */
export function TopicButton({ topic, onPress }: { topic: HelpTopic; onPress: () => void }) {
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open help topic: ${topic.title}`}
            onPress={onPress}
            className={ROW}
        >
            <RowContent topic={topic} />
        </Pressable>
    )
}

function RowContent({ topic }: { topic: HelpTopic }) {
    const color = useThemeColor('muted-foreground')
    return (
        <>
            <View className="flex-1">
                <Text className="text-base text-foreground">{topic.title}</Text>
                <Text className="mt-0.5 text-sm text-muted-foreground">{topic.summary}</Text>
            </View>
            <ChevronRight size={18} color={color} />
        </>
    )
}
