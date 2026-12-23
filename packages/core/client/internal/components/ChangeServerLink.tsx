import { TextLink } from '@tinycld/core/client/internal/components/connect/TextLink'
import { CONNECT_HREF } from '@tinycld/core/client/lib/org-routes'
import { router } from 'one'

/** To the list of the saved servers, where the user can also add one. The current server keeps its session. */
export function ChangeServerLink() {
    return (
        <TextLink
            testID="change-server"
            label="Change server"
            onPress={() => router.push(CONNECT_HREF)}
        />
    )
}
