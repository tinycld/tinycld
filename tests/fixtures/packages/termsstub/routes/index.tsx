import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import { View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** The field takes the focus, as on a page for data entry: keys that the user types on the terms must not go to it. */
export default function TermsStubLanding() {
    return (
        <View className="flex-1 gap-4 bg-background p-4" testID="termsstub-landing">
            <EmptyState message="Terms stub landing" />
            <PlainInput
                autoFocus
                className="rounded-lg border border-border p-3 text-foreground"
                accessibilityLabel="Terms stub input"
                testID="termsstub-input"
            />
        </View>
    )
}
