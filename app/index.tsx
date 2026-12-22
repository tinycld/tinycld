import { useAuth } from '@tinycld/core/lib/auth'
import { useSavedServers } from '@tinycld/core/lib/use-saved-servers'
import { Pressable, Text, View } from 'react-native'

// The start page until the shell and the sign-in form are there. The e2e specs of the session use it.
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
            {serverLinks}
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
