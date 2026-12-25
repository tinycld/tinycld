import { ContentHeading } from '@tinycld/core/client/components/ContentHeading'
import { MarkdownRenderer } from '@tinycld/core/client/components/MarkdownRenderer'
import { linkTarget } from '@tinycld/core/client/internal/lib/markdown/links'
import { log } from '@tinycld/core/client/lib/logger'
import { type RefObject, useEffect } from 'react'
import { Linking, type ScrollViewInstance, View } from 'react-native'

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

interface ConfirmationProps {
    body: string
    scrollRef: RefObject<ScrollViewInstance | null>
}

/** What takes the place of the form after a Send. The heading takes the focus, so that a person learns of the Send. */
export function Confirmation({ body, scrollRef }: ConfirmationProps) {
    // Native keeps the offset of the form, and the move of a screen reader's cursor does not scroll
    useEffect(() => scrollRef.current?.scrollTo({ y: 0, animated: false }), [scrollRef])
    return (
        <View testID="web-form-confirmation">
            {/* Not in sight: the text of the owner says the same, and two times is one too many */}
            <ContentHeading aria-level={2} className="sr-only">
                Your answers were sent
            </ContentHeading>
            <ConfirmationText body={body} />
        </View>
    )
}

/** The text of the owner. It is a text of a user, so its `⌘` stays and its tables are no list of shortcuts. */
function ConfirmationText({ body }: { body: string }) {
    return (
        <MarkdownRenderer
            body={body}
            followsLink={opensOutside}
            onLinkPress={openOutside}
            translateModifierKeys={false}
            shortcutTableHeuristic={false}
            highestHeadingLevel={2}
        />
    )
}
