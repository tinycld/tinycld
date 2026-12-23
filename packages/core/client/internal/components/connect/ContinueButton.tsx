import { shownName } from '@tinycld/core/client/internal/lib/server-text'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { router } from 'one'

/** The way out of a page that a link opened: the app of the signed-in user, or the sign-in. */
export function ContinueButton() {
    const { user } = useAuth({ throwIfAnon: false })
    const label = user === null ? 'Go to sign in' : `Continue as ${shownName(user)}`
    return (
        <Button
            testID="link-continue"
            size="lg"
            // 44 px for a finger
            className="min-h-11 w-full px-3"
            onPress={() => router.replace('/')}
        >
            <ButtonText numberOfLines={1}>{label}</ButtonText>
        </Button>
    )
}
