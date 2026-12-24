import { recoveryOf } from '@tinycld/core/client/internal/lib/load-recovery'
import { reportRenderError } from '@tinycld/core/client/internal/lib/render-error'
import { scrub } from '@tinycld/core/client/internal/lib/sentry-scrub'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { AlertTriangle } from 'lucide-react-native'
import type { ErrorBoundaryProps } from 'one'
import { useEffect } from 'react'
import { ScrollView, Text, View } from 'react-native'

/**
 * Shows in the place of a page that threw while it rendered, and reports the error. Each route file exports it as
 * `ErrorBoundary`: for a file that has none, One shows a view of its own and reports nothing. One uses no such export of
 * the root layout, so that file has `RootErrorBoundary`.
 */
export function AppErrorBoundary({ error, retry }: ErrorBoundaryProps) {
    const action = recoveryOf(error, () => void retry())
    const dangerColor = useThemeColor('danger')
    useEffect(() => reportRenderError(error), [error])
    return (
        <View
            testID="error-boundary"
            className="flex-1 items-center justify-center bg-background p-6"
        >
            <View className="w-full max-w-lg items-center gap-4">
                <AlertTriangle size={36} color={dangerColor} />
                <Text className="text-center text-lg font-semibold text-foreground">
                    Something went wrong
                </Text>
                <Text className="text-center text-sm text-muted-foreground">
                    This page had an unexpected error.
                </Text>
                <Button testID="error-boundary-retry" onPress={action.run}>
                    <ButtonText>{action.label}</ButtonText>
                </Button>
                {/* For a user who sends it to another person, so it has no secret */}
                <ScrollView
                    testID="error-boundary-stack"
                    className="max-h-40 w-full rounded-lg bg-surface-secondary p-3"
                >
                    <Text className="text-xs text-muted-foreground" selectable>
                        {scrub(error.stack ?? error.message)}
                    </Text>
                </ScrollView>
            </View>
        </View>
    )
}
