import { TermsDialog } from '@tinycld/core/client/internal/components/package-terms/TermsDialog'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import type { PackageTermsEntry } from '@tinycld/core/client/internal/lib/terms/use-package-terms'
import { useTermsReview } from '@tinycld/core/client/internal/lib/terms/use-terms-review'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ChevronRight } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'

/** The terms of the installed apps, also of those that are hidden or closed. */
export function PackageTermsScreen() {
    return (
        <CoreSettingsScreen id="system-package-terms" title="App terms" help="core:package-terms">
            <TermsOfApps />
        </CoreSettingsScreen>
    )
}

function TermsOfApps() {
    const terms = useTermsReview()
    const rows = terms.entries.map(entry => (
        <TermsRow key={entry.package} entry={entry} onOpen={() => terms.open(entry.package)} />
    ))
    const unreadable = terms.unreadable.map(app => (
        <UnreadableRow key={app.package} packageName={app.package} name={app.name} />
    ))
    return (
        <View testID="settings-package-terms">
            <SettingsGroup title="Apps with terms">
                <Text className="px-4 pt-3.5 pb-2 text-sm text-muted-foreground">
                    Nobody can use an app with terms until you agree to them. Press an app to read
                    its terms.
                </Text>
                {rows}
                {unreadable}
                <MissingTerms
                    isVisible={!terms.isReady}
                    isError={terms.isError}
                    onRetry={terms.retry}
                />
                <NoTerms isVisible={terms.isEmpty} />
            </SettingsGroup>
            <TermsDialog {...terms.dialog} />
        </View>
    )
}

interface MissingTermsProps {
    isVisible: boolean
    isError: boolean
    onRetry: () => void
}

function MissingTerms({ isVisible, isError, onRetry }: MissingTermsProps) {
    if (!isVisible) return null
    return (
        <LoadingOrFailure
            testID="pkg-terms-failure"
            what="page"
            isError={isError}
            onRetry={onRetry}
        />
    )
}

function NoTerms({ isVisible }: { isVisible: boolean }) {
    return isVisible ? <ListMessage text="No installed app has terms." /> : null
}

const STATE_TEXT = {
    accepted: 'Accepted',
    declined: 'Declined',
    undecided: 'Not accepted',
} as const

function stateTextOf({ state, isDeclined }: PackageTermsEntry): string {
    if (state === 'accepted') return STATE_TEXT.accepted
    return isDeclined ? STATE_TEXT.declined : STATE_TEXT.undecided
}

const ROW = 'min-h-11 flex-row items-center gap-3 border-t border-border px-4 py-3'

function TermsRow({ entry, onOpen }: { entry: PackageTermsEntry; onOpen: () => void }) {
    const color = useThemeColor('muted-foreground')
    return (
        <Pressable
            testID={`pkg-terms-open-${entry.package}`}
            accessibilityRole="button"
            onPress={onOpen}
            className={`${ROW} web:focus-visible:outline-none web:focus-visible:ring-2 web:focus-visible:ring-inset web:focus-visible:ring-ring`}
        >
            <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-base text-foreground">{entry.name}</Text>
                <Text className="text-sm text-muted-foreground">{`Version ${entry.version}`}</Text>
            </View>
            <Text testID={`pkg-terms-state-${entry.package}`} className="text-sm text-foreground">
                {stateTextOf(entry)}
            </Text>
            <ChevronRight size={18} color={color} />
        </Pressable>
    )
}

function UnreadableRow({ packageName, name }: { packageName: string; name: string }) {
    return (
        <View className={ROW}>
            <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-base text-foreground">{name}</Text>
                <Text
                    testID={`pkg-terms-state-${packageName}`}
                    className="text-sm text-muted-foreground"
                >
                    The terms of this app cannot be read. Tell your administrator.
                </Text>
            </View>
        </View>
    )
}
