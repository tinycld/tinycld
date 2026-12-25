import { ContentHeading } from '@tinycld/core/client/components/ContentHeading'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import { useOpenFormHosts } from '@tinycld/core/client/internal/lib/forms/use-open-form-hosts'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { useLocalSearchParams } from 'one'
import { Text, View } from 'react-native'
import { FormsHostList } from './FormsHostList'
import { FormsList } from './FormsList'
import { HostsLoadError } from './HostsLoadError'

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
function HostHeading({ hosts, hostKey }: { hosts: readonly FormHost[]; hostKey?: string }) {
    const host = hosts.find(found => found.key === hostKey)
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
    const { hosts, isReady, isFailed, retry } = useOpenFormHosts()
    const params = useLocalSearchParams<{ host?: string }>()
    // Not before the hosts of the packages are there: with one host now, more can come
    const only = isReady && !isFailed && hosts.length === 1 ? hosts[0].key : undefined
    const hostKey = params.host ?? only
    const isLoading = !isReady && hostKey !== undefined && !hosts.some(h => h.key === hostKey)
    return (
        <>
            <HostsLoadError isVisible={isFailed} onRetry={retry} />
            <HostHeading hosts={hosts} hostKey={hostKey} />
            <HostContent hosts={hosts} hostKey={hostKey} isVisible={!isLoading} />
        </>
    )
}

interface HostContentProps {
    hosts: readonly FormHost[]
    hostKey: string | undefined
    isVisible: boolean
}

function HostContent({ hosts, hostKey, isVisible }: HostContentProps) {
    if (!isVisible) return null
    if (!hostKey) return <FormsHostList hosts={hosts} onPick={pickHost} />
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
