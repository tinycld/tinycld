import { NO_PACKAGE_HELP } from '@tinycld/core/client/internal/components/help/help-texts'
import { ReportIssueRow } from '@tinycld/core/client/internal/components/help/ReportIssueRow'
import { TopicButton } from '@tinycld/core/client/internal/components/help/TopicRow'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useHelpStore } from '@tinycld/core/client/internal/lib/help/store'
import { useHelpGroup } from '@tinycld/core/client/internal/lib/help/use-help-topics'
import { View } from 'react-native'

/** The topics of one package in the drawer. A topic opens in the drawer too, with a way back to the list. */
export function PackageTopicList({ packageName }: { packageName: string }) {
    const group = useHelpGroup(packageName)
    const navigateToTopic = useHelpStore(state => state.navigateToTopic)
    const rows = group?.topics.map(topic => (
        <TopicButton key={topic.id} topic={topic} onPress={() => navigateToTopic(topic.id)} />
    ))
    return (
        <View>
            {rows ?? <ListMessage text={NO_PACKAGE_HELP} />}
            <ReportIssueRow packageName={packageName} />
        </View>
    )
}
