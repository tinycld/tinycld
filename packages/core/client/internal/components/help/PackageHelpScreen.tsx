import { HelpPage } from '@tinycld/core/client/internal/components/help/HelpPage'
import {
    NO_PACKAGE_HELP,
    packageHelpTitle,
} from '@tinycld/core/client/internal/components/help/help-texts'
import { ReportIssueRow } from '@tinycld/core/client/internal/components/help/ReportIssueRow'
import { TopicLinks } from '@tinycld/core/client/internal/components/help/TopicRow'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { UnknownApp } from '@tinycld/core/client/internal/components/workspace/PackageGate'
import { usePackageGate } from '@tinycld/core/client/internal/lib/closed-packages'
import { useHelpGroup } from '@tinycld/core/client/internal/lib/help/use-help-topics'
import { View } from 'react-native'

/** The topics of one package. */
export function PackageHelpScreen({ packageName }: { packageName: string }) {
    const group = useHelpGroup(packageName)
    // Not "Not found": the topics can still come
    if (usePackageGate(packageName) === 'loading') return <UnknownApp name={packageName} />
    if (group === null) {
        return (
            <HelpPage title="Not found">
                <ListMessage text={NO_PACKAGE_HELP} />
                <ReportIssueRow packageName={packageName} />
            </HelpPage>
        )
    }
    return (
        <HelpPage title={packageHelpTitle(group.label)}>
            <View testID="help-topics">
                <TopicLinks title="Topics" topics={group.topics} />
            </View>
            <ReportIssueRow packageName={packageName} />
        </HelpPage>
    )
}
