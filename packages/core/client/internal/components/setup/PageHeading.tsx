import { ContentHeading } from '@tinycld/core/client/components/ContentHeading'

/** The one heading of a page of the setup. It takes the focus when the page opens, also at the load of the app. */
export function PageHeading({ text, className = '' }: { text: string; className?: string }) {
    return (
        <ContentHeading
            aria-level={1}
            className={`text-3xl font-bold text-foreground ${className}`}
        >
            {text}
        </ContentHeading>
    )
}
