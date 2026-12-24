import type { HelpBodyProps } from '@tinycld/core/client/internal/components/help/help-body-props'
import { proseText } from '@tinycld/core/client/internal/lib/markdown/prose'
import { isApplePlatform } from '@tinycld/core/client/lib/shortcuts/keys'
import { Text } from 'react-native'

/**
 * The text of a topic with its Markdown marks, because `MarkdownRenderer` throws on web until G79 of `FERROBASE-GAPS.md`
 * closes. The PR that raises the pin to a commit with G79 deletes this file, and `HelpBody.tsx` is then for web too.
 */
export function HelpBody({ body }: HelpBodyProps) {
    return (
        <Text selectable className="text-base text-foreground">
            {proseText(body, !isApplePlatform)}
        </Text>
    )
}
