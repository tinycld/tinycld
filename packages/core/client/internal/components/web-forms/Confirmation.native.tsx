import { MarkdownRenderer } from '@tinycld/core/client/components/MarkdownRenderer'

/** The text after a Send. */
export function ConfirmationText({ body }: { body: string }) {
    return <MarkdownRenderer body={body} purpose="documentation" />
}
