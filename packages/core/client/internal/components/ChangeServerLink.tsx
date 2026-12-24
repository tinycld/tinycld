import { TextLink } from '@tinycld/core/client/internal/components/connect/TextLink'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { CONNECT_HREF } from '@tinycld/core/client/lib/org-routes'

/** To the list of the saved servers, where the user can also add one. The current server keeps its session. */
export function ChangeServerLink() {
    return (
        <TextLink
            testID="change-server"
            label="Change server"
            onPress={() => openPage(CONNECT_HREF)}
        />
    )
}
