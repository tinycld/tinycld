import { MarkdownRenderer } from '@tinycld/core/client/components/MarkdownRenderer'
import { openLinkOutside } from '@tinycld/core/client/internal/lib/markdown/links'
import { Text, View } from 'react-native'

/** The text of the terms. The author of the package wrote it, so no link of it moves the user in the app. */
export function TermsDocument({ version, body }: { version: string; body: string }) {
    return (
        <View testID="pkg-terms-body" className="gap-2">
            <Text className="text-xs text-muted-foreground">{`Version ${version}`}</Text>
            {/* The words of a contract show as the author wrote them */}
            <MarkdownRenderer
                body={body}
                onLinkPress={openLinkOutside}
                translateModifierKeys={false}
                shortcutTableHeuristic={false}
            />
        </View>
    )
}
