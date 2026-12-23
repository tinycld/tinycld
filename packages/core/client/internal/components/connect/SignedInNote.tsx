import { FormMessage } from '@tinycld/core/client/internal/components/connect/FormMessage'
import { shownName } from '@tinycld/core/client/internal/lib/server-text'
import { useShownUser } from '@tinycld/core/client/internal/lib/use-shown-user'
import { DataProvider } from '@tinycld/core/client/lib/data-context'

interface SignedInNoteProps {
    isVisible?: boolean
    /** What the page does to the signed-in user. */
    effect: string
    testID: string
}

/** For a page that a link opened while a user is signed in: the server does not tell whose link it is. */
export function SignedInNote({ isVisible = true, ...note }: SignedInNoteProps) {
    if (!isVisible) return null
    // Such a page has no data of its own, and the name comes from the row of the user
    return (
        <DataProvider>
            <Note {...note} />
        </DataProvider>
    )
}

function Note({ effect, testID }: Omit<SignedInNoteProps, 'isVisible'>) {
    const text = `You are signed in as ${shownName(useShownUser())}. ${effect}`
    return <FormMessage testID={testID} tone="info" text={text} />
}
