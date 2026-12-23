import { usePackageLabel } from '@tinycld/core/client/internal/lib/help/use-help-topics'
import { useReportIssue } from '@tinycld/core/client/lib/help/use-report-issue'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Bug, ExternalLink } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'

/** Opens the page for a new issue of a package. It shows nothing for a package that is not installed. */
export function ReportIssueRow({ packageName }: { packageName: string }) {
    const reportIssue = useReportIssue(packageName)
    const label = usePackageLabel(packageName)
    const color = useThemeColor('muted-foreground')
    if (reportIssue === null) return null
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Report an issue with ${label}`}
            onPress={reportIssue}
            className="flex-row items-center gap-3 px-4 py-3.5 hover:bg-foreground/5 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-inset web:focus-visible:ring-ring"
        >
            <Bug size={18} color={color} />
            <View className="flex-1">
                <Text className="text-base text-foreground">Report an issue</Text>
                <Text className="mt-0.5 text-sm text-muted-foreground">
                    Opens GitHub in your browser
                </Text>
            </View>
            <ExternalLink size={18} color={color} />
        </Pressable>
    )
}
