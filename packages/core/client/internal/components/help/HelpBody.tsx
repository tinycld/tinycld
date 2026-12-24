import { MarkdownRenderer } from '@tinycld/core/client/components/MarkdownRenderer'
import type { HelpBodyProps } from '@tinycld/core/client/internal/components/help/help-body-props'

/** The text of a topic. It does not scroll. */
export function HelpBody({ body, imageUri }: HelpBodyProps) {
    return <MarkdownRenderer body={body} transformImageUri={imageUri} />
}
