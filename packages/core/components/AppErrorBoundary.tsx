import { log } from '@tinycld/core/lib/logger'
import { useThemeColor } from '@tinycld/core/lib/use-app-theme'
import { Button, ButtonText } from '@tinycld/core/ui/button'
import { AlertTriangle } from 'lucide-react-native'
import { type ErrorBoundaryProps, isChunkLoadError } from 'one'
import { useEffect } from 'react'
import { ScrollView, Text, View } from 'react-native'

const CONTEXT = 'core.error-boundary'

function reportError(error: Error): void {
    // The usual cause is a new version on the server, and One loads the page again
    if (isChunkLoadError(error)) log.warn(CONTEXT, error.message)
    else log.error(CONTEXT, error)
}

/**
 * Shows in the place of a page that threw while it rendered, and reports the error. Each route file exports it as
 * `ErrorBoundary`: for a file that has none, One shows a view of its own and reports nothing.
 */
export function AppErrorBoundary({ error, retry }: ErrorBoundaryProps) {
    const dangerColor = useThemeColor('danger')
    useEffect(() => reportError(error), [error])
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
                <Button testID="error-boundary-retry" onPress={() => void retry()}>
                    <ButtonText>Try again</ButtonText>
                </Button>
                {/* For a user who tells another person about the error */}
                <ScrollView
                    testID="error-boundary-stack"
                    className="max-h-40 w-full rounded-lg bg-muted p-3"
                >
                    <Text className="text-xs text-muted-foreground" selectable>
                        {error.stack ?? error.message}
                    </Text>
                </ScrollView>
            </View>
        </View>
    )
}
