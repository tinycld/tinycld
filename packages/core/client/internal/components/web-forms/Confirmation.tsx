import { MarkdownRenderer } from '@tinycld/core/client/components/MarkdownRenderer'
import { linkTarget } from '@tinycld/core/client/internal/lib/markdown/links'
import { log } from '@tinycld/core/client/lib/logger'
import { Linking } from 'react-native'

// The page of a form has no app around it: an address of a page would open the app, and start a session of the visitor,
// in the page of the form. So only an address with `http`, `https` or `mailto` is a link
function opensOutside(href: string): boolean {
    const target = linkTarget(href, null)
    return target !== null && 'url' in target
}

/** Outside the page of the form, also for an address of this server. On web, a new tab with no opener. */
function openOutside(href: string): boolean {
    Linking.openURL(href).catch(() =>
        log.info('core.forms.confirmation', 'the device did not open a link')
    )
    return true
}

/** The text after a Send. It is a text of a user, so its `⌘` stays and its tables are no list of shortcuts. */
export function ConfirmationText({ body }: { body: string }) {
    return (
        <MarkdownRenderer
            body={body}
            followsLink={opensOutside}
            onLinkPress={openOutside}
            translateModifierKeys={false}
            shortcutTableHeuristic={false}
        />
    )
}
