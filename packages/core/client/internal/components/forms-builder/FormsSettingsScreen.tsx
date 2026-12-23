import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { useFormHosts } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { router, useLocalSearchParams } from 'one'
import { ScrollView, Text, View } from 'react-native'
import { FormsHostList } from './FormsHostList'
import { FormsList } from './FormsList'

function openForm(formId: string) {
    router.push(appHref(`settings/forms/${formId}`))
}

function pickHost(host: string) {
    router.push(appHref(`settings/forms?host=${encodeURIComponent(host)}`))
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
            <ScrollView contentContainerClassName="p-4">
                <View className="w-full max-w-[640px] self-center">
                    <Text className="text-muted-foreground mb-2">
                        Record types that packages let you customize.
                    </Text>
                    <Body />
                </View>
            </ScrollView>
        </CoreSettingsScreen>
    )
}
