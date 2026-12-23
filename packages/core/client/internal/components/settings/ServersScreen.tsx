import {
    RemoveServerConfirm,
    useServerRemoval,
} from '@tinycld/core/client/internal/components/connect/RemoveServerConfirm'
import { SavedServerList } from '@tinycld/core/client/internal/components/connect/SavedServerList'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { canSwitchInPlace } from '@tinycld/core/client/internal/lib/server-handoff'
import { useSavedServers } from '@tinycld/core/client/internal/lib/use-saved-servers'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { CONNECT_HREF } from '@tinycld/core/client/lib/org-routes'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import { Plus } from 'lucide-react-native'
import { router } from 'one'
import { ScrollView, Text, View } from 'react-native'

// The native app holds the sign-in of each server. A browser keeps them apart, so a web page cannot promise the same.
const NATIVE_COPY = {
    intro: 'Change between the servers that you signed in to. Each server keeps its own account and data. A change does not sign you out of the others.',
    disconnect:
        'This signs you out and removes this server from the app. It does not delete your account on the server. You stay signed in to your other servers.',
}
const WEB_COPY = {
    intro: 'The servers that you opened from this browser. A server opens at its own address, in this tab. If you are not signed in to that server, you sign in there.',
    disconnect:
        'This signs you out and opens the page where you select another server. It does not delete your account on this server.',
}

const screenCopy = () => (canSwitchInPlace() ? NATIVE_COPY : WEB_COPY)

/** The servers of this device: open one, add one, remove one. */
export function ServersScreen() {
    return (
        <CoreSettingsScreen id="account-servers" title="Servers" help="core:servers">
            <ScrollView contentContainerClassName="p-4">
                <View className="w-full max-w-[640px] gap-6 self-center">
                    <Servers />
                    <DisconnectServer />
                </View>
            </ScrollView>
        </CoreSettingsScreen>
    )
}

function Servers() {
    const removal = useServerRemoval()
    return (
        <View className="gap-4">
            <Text testID="servers-intro" className="text-sm text-muted-foreground">
                {screenCopy().intro}
            </Text>
            <SavedServerList canOpenCurrent={false} onRemove={removal.request} />
            <RemoveServerConfirm removal={removal} />
            <Button
                testID="settings-add-server"
                variant="outline"
                onPress={() => router.push(CONNECT_HREF)}
                className="self-start"
            >
                <ButtonIcon as={Plus} />
                <ButtonText>Add server</ButtonText>
            </Button>
        </View>
    )
}

function useDisconnect() {
    const { activeOrigin, remove } = useSavedServers()
    return useMutation({
        mutationFn: async () => {
            if (activeOrigin === null) return
            // First, because the sign-out takes this screen away. The page of the servers opens with no user.
            router.replace(CONNECT_HREF)
            await remove(activeOrigin)
        },
    })
}

function DisconnectServer() {
    const { mutate, isPending } = useDisconnect()
    return (
        <SettingsGroup title="Disconnect server">
            <View className="gap-3 p-4">
                <Text className="text-sm text-muted-foreground">{screenCopy().disconnect}</Text>
                <Button
                    testID="disconnect-server"
                    variant="outline"
                    isDisabled={isPending}
                    onPress={() => mutate()}
                    className="self-start"
                >
                    <ButtonText>Disconnect</ButtonText>
                </Button>
            </View>
        </SettingsGroup>
    )
}
