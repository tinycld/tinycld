import { useAuth } from '@tinycld/core/lib/auth'
import { DataProvider } from '@tinycld/core/lib/data-context'
import { useCurrentRole } from '@tinycld/core/lib/use-current-role'
import { useSavedServers } from '@tinycld/core/lib/use-saved-servers'
import { useUserPreference } from '@tinycld/core/lib/use-user-preference'
import { Pressable, Text, View } from 'react-native'

// The start page until the shell and the sign-in form are there. The e2e specs of the session and the data use it.
export default function Start() {
    const { user, logout } = useAuth({ throwIfAnon: false })
    const { servers, switchTo } = useSavedServers()
    const serverLinks = servers.map(({ origin, label }) => (
        <TextButton key={origin} label={label} onPress={() => switchTo(origin)} />
    ))
    return (
        <View>
            <Text testID="shell-start" className="text-foreground">
                TinyCld
            </Text>
            <Text testID="shell-user" className="text-foreground">
                {user?.email ?? 'Signed out'}
            </Text>
            <TextButton label="Sign out" onPress={logout} />
            <DataProvider>
                <Note />
            </DataProvider>
            {serverLinks}
        </View>
    )
}

/** A record of the signed-in user, to read and to write. */
function Note() {
    const { role } = useCurrentRole()
    const [note, setNote, { isReady }] = useUserPreference('core', 'start-note', 'No note')
    return (
        <View>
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
            <Text className="text-foreground">{label}</Text>
        </Pressable>
    )
}
