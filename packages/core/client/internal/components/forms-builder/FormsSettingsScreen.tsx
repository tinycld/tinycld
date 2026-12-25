import { ContentHeading } from '@tinycld/core/client/components/ContentHeading'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { useFormHost, useFormHosts } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { useLocalSearchParams } from 'one'
import { Text, View } from 'react-native'
import { FormsHostList } from './FormsHostList'
import { FormsList } from './FormsList'

function openForm(formId: string) {
    openPage(appHref(`settings/forms/${formId}`))
}

function pickHost(host: string) {
    openPage(appHref(`settings/forms?host=${encodeURIComponent(host)}`))
}

/**
 * What is below, where there are several hosts. It stays while the list of hosts and the forms of one change places, and
 * takes the focus then: the pressed row is gone, and a screen reader learns which host is open.
 */
function HostHeading({ hostKey }: { hostKey: string | undefined }) {
    const hosts = useFormHosts()
    const host = useFormHost(hostKey)
    if (hosts.length <= 1) return null
    return (
        <ContentHeading
            step={hostKey ?? ''}
            takesFocusOnMount={false}
            aria-level={2}
            className="text-foreground text-lg font-semibold mb-2"
            testID="forms-host-heading"
        >
            {host?.label ?? 'Record types'}
        </ContentHeading>
    )
}

function Body() {
    const hosts = useFormHosts()
    const params = useLocalSearchParams<{ host?: string }>()
    const hostKey = params.host ?? (hosts.length === 1 ? hosts[0].key : undefined)
    return (
        <>
            <HostHeading hostKey={hostKey} />
            <HostContent hostKey={hostKey} />
        </>
    )
}

function HostContent({ hostKey }: { hostKey: string | undefined }) {
    if (!hostKey) return <FormsHostList onPick={pickHost} />
    return <FormsList hostKey={hostKey} onOpen={openForm} />
}

export function FormsSettingsScreen() {
    return (
        <CoreSettingsScreen id="forms" title="Forms" help="core:forms">
            <View>
                <Text className="text-muted-foreground mb-2">
                    Record types that packages let you customize.
                </Text>
                <Body />
            </View>
        </CoreSettingsScreen>
    )
}
