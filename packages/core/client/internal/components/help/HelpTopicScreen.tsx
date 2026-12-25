import { HelpPage } from '@tinycld/core/client/internal/components/help/HelpPage'
import { HelpTopicView } from '@tinycld/core/client/internal/components/help/HelpTopicView'
import { UNKNOWN_TOPIC } from '@tinycld/core/client/internal/components/help/help-texts'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { UnknownApp } from '@tinycld/core/client/internal/components/workspace/PackageGate'
import { usePackageGate } from '@tinycld/core/client/internal/lib/closed-packages'
import { useHelpTopic } from '@tinycld/core/client/internal/lib/help/use-help-topics'
import type { HelpTopicId } from '@tinycld/core/client/lib/help/types'
import { Text } from 'react-native'

/** The page of one topic, for a link that a person sends. */
export function HelpTopicScreen({ id }: { id: HelpTopicId }) {
    const topic = useHelpTopic(id)
    const [packageName] = id.split(':')
    // Not "Not found": the topic can still come
    if (usePackageGate(packageName) === 'loading') return <UnknownApp name={packageName} />
    if (topic === null) {
        return (
            <HelpPage title="Not found">
                <ListMessage text={UNKNOWN_TOPIC} />
            </HelpPage>
        )
    }
    return (
        <HelpPage title={topic.title}>
            <Text className="text-base text-muted-foreground">{topic.summary}</Text>
            <HelpTopicView topic={topic} />
        </HelpPage>
    )
}
