import { AuthGate } from '@tinycld/core/components/workspace/AuthGate'
import { useAuth } from '@tinycld/core/lib/auth'
import { DataProvider } from '@tinycld/core/lib/data-context'
import { CONNECT_HREF } from '@tinycld/core/lib/org-routes'
import { useCurrentRole } from '@tinycld/core/lib/use-current-role'
import { useDeviceInsets } from '@tinycld/core/lib/use-safe-area'
import { useSavedServers } from '@tinycld/core/lib/use-saved-servers'
import { useUserPreference } from '@tinycld/core/lib/use-user-preference'
import { router } from 'one'
import { Pressable, Text, View } from 'react-native'

export default function Start() {
    return (
        <AuthGate>
            <Home />
        </AuthGate>
    )
}

// The signed-in page until the shell is there. The e2e specs of the session and the data use it.
function Home() {
    const { user, logout } = useAuth()
    const { servers, switchTo } = useSavedServers()
    const { top, bottom, left, right } = useDeviceInsets()
    const serverLinks = servers.map(({ origin, label }) => (
        <TextButton key={origin} label={label} onPress={() => switchTo(origin)} />
    ))
    return (
        <View
            testID="nav-home"
            className="flex-1 bg-background"
            style={{
                paddingTop: top,
                paddingBottom: bottom,
                paddingLeft: left,
                paddingRight: right,
            }}
        >
            <View className="items-start gap-3 p-6">
                <Text testID="shell-start" className="text-foreground">
                    TinyCld
                </Text>
                <Text testID="shell-user" className="text-foreground">
                    {user.email}
                </Text>
                <TextButton label="Sign out" onPress={logout} />
                <DataProvider>
                    <Note />
                </DataProvider>
                {serverLinks}
                <TextButton label="Servers" onPress={() => router.push(CONNECT_HREF)} />
            </View>
        </View>
    )
}

/** A record of the signed-in user, to read and to write. */
function Note() {
    const { role } = useCurrentRole()
    const [note, setNote, { isReady }] = useUserPreference('core', 'start-note', 'No note')
    return (
        <View className="gap-3">
            <Text testID="start-note" className="text-foreground">
                {isReady ? note : 'Loading'}
            </Text>
            <TextButton label="Save a note" onPress={() => setNote(`Note of the ${role}`)} />
        </View>
    )
}

function TextButton({ label, onPress }: { label: string; onPress: () => void }) {
    return (
        <Pressable accessibilityRole="button" onPress={onPress}>
            <Text className="text-foreground underline">{label}</Text>
        </Pressable>
    )
}
