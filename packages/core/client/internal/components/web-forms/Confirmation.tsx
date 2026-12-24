import { MarkdownRenderer } from '@tinycld/core/client/components/MarkdownRenderer'

/** The text after a Send. It is a text of a user, so its `⌘` stays and its tables are no list of shortcuts. */
export function ConfirmationText({ body }: { body: string }) {
    return (
        <MarkdownRenderer
            body={body}
            translateModifierKeys={false}
            shortcutTableHeuristic={false}
        />
    )
}
