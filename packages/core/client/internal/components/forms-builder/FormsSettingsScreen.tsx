import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { useFormHosts } from '@tinycld/core/client/lib/forms/use-form-hosts'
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

function Body() {
    const hosts = useFormHosts()
    const params = useLocalSearchParams<{ host?: string }>()
    const hostKey = params.host ?? (hosts.length === 1 ? hosts[0].key : undefined)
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
