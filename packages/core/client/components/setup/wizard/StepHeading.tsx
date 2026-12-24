import { HelpIcon } from '@tinycld/core/client/components/help/HelpIcon'
import { PageHeading } from '@tinycld/core/client/internal/components/setup/PageHeading'
import type { HelpTopicId } from '@tinycld/core/client/lib/help/types'
import { Text, View } from 'react-native'

interface StepHeadingProps {
    title: string
    /** One or two sentences below the title. */
    lead: string
    helpTopic?: HelpTopicId
}

/** The title of a setup step: the one heading of the page. It takes the focus when the step opens. */
export function StepHeading({ title, lead, helpTopic }: StepHeadingProps) {
    return (
        <View className="mb-6 gap-2">
            <View className="flex-row items-center gap-2">
                <PageHeading text={title} className="shrink" />
                <StepHelp topic={helpTopic} />
            </View>
            <Text className="max-w-[480px] text-base text-muted-foreground">{lead}</Text>
        </View>
    )
}

function StepHelp({ topic }: { topic: HelpTopicId | undefined }) {
    if (!topic) return null
    return <HelpIcon topic={topic} />
}
