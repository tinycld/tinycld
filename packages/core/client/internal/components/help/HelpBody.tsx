import { MarkdownRenderer } from '@tinycld/core/client/components/MarkdownRenderer'

interface HelpBodyProps {
    /** The Markdown text of the topic, with its tokens filled in. */
    body: string
    /** Gives the address of an image of the topic. One function for each topic and theme. */
    imageUri: (ref: string) => string
}

/** The text of a topic. It does not scroll. */
export function HelpBody({ body, imageUri }: HelpBodyProps) {
    return <MarkdownRenderer body={body} transformImageUri={imageUri} />
}
