import { shownName } from '@tinycld/core/client/internal/lib/server-text'
import { useShownUser } from '@tinycld/core/client/internal/lib/use-shown-user'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { DataProvider } from '@tinycld/core/client/lib/data-context'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'

/** The way out of a page that a link opened: the app of the signed-in user, or the sign-in. */
export function ContinueButton() {
    const { user } = useAuth({ throwIfAnon: false })
    const label =
        user === null ? (
            <Label text="Go to sign in" />
        ) : (
            <DataProvider>
                <UserLabel />
            </DataProvider>
        )
    return (
        <Button
            testID="link-continue"
            size="lg"
            // 44 px for a finger
            className="min-h-11 w-full px-3"
            onPress={() => openPage('/', { action: 'replace' })}
        >
            {label}
        </Button>
    )
}

const UserLabel = () => <Label text={`Continue as ${shownName(useShownUser())}`} />

const Label = ({ text }: { text: string }) => <ButtonText numberOfLines={1}>{text}</ButtonText>
