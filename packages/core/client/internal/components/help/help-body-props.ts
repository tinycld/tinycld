export interface HelpBodyProps {
    /** The Markdown text of the topic, with its tokens filled in. */
    body: string
    /** Gives the address of an image of the topic. One function for each topic and theme. */
    imageUri: (ref: string) => string
}
