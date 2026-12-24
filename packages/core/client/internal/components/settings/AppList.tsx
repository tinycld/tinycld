import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { getIcon } from '@tinycld/core/client/internal/components/workspace/package-icon-map'
import { pressOnSpace } from '@tinycld/core/client/internal/lib/press-on-space'
import { useHiddenApps } from '@tinycld/core/client/internal/lib/use-hidden-apps'
import { useIsAfter } from '@tinycld/core/client/internal/lib/use-is-after'
import { choiceA11y } from '@tinycld/core/client/lib/a11y-state'
import { type NavPackage, useSortedPackages } from '@tinycld/core/client/lib/packages'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Square, SquareCheckBig } from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, type PressableProps, Text, View } from 'react-native'

/** With no answer from the server there is no error for a long time, so the list says it itself. */
const LATE_MS = 5_000

/** One card for each installed app: a checked one shows. Only for the owner, whom the server lets change it. */
export function AppList() {
    const apps = useSortedPackages()
    const { hidden, isReady, isError, retry, setHidden } = useHiddenApps()
    const [tries, setTries] = useState(0)
    const tryAgain = () => {
        setTries(tries + 1)
        void retry()
    }
    if (apps.length === 0) return <ListMessage text="No apps are installed." />
    // No cards: a card would say that a hidden app shows
    if (isError) return <Failure onRetry={tryAgain} />
    // The key gives each try its own time to wait
    if (!isReady) return <Loading key={tries} onRetry={tryAgain} />
    const cards = apps.map(app => {
        const isShown = !hidden.has(app.package)
        return (
            <AppCard
                key={app.package}
                app={app}
                isShown={isShown}
                onPress={() => setHidden(app.package, isShown)}
            />
        )
    })
    return (
        <View role="group" accessibilityLabel="Apps that show" className="flex-row flex-wrap p-2.5">
            {cards}
        </View>
    )
}

interface RetryProps {
    onRetry: () => void
}

function Loading({ onRetry }: RetryProps) {
    const isLate = useIsAfter(LATE_MS)
    return isLate ? <Failure onRetry={onRetry} /> : <LoadingState />
}

const Failure = ({ onRetry }: RetryProps) => (
    <LoadFailure testID="app-list-failure" isVisible onRetry={onRetry} />
)

interface AppCardProps {
    app: NavPackage
    isShown: boolean
    onPress: () => void
}

function AppCard({ app, isShown, onPress }: AppCardProps) {
    const color = useThemeColor('foreground')
    const mutedColor = useThemeColor('muted-foreground')
    const Icon = getIcon(app.icon)
    const Mark = isShown ? SquareCheckBig : Square
    const onKeyDown: PressableProps['onKeyDown'] = event => pressOnSpace(event, onPress)
    return (
        <View className="w-full p-1.5 md:w-1/2">
            <Pressable
                testID={`setup-app-${app.package}`}
                {...choiceA11y('checkbox', isShown)}
                accessibilityLabel={app.label}
                onPress={onPress}
                onKeyDown={onKeyDown}
                className="min-h-14 flex-row items-center gap-3 rounded-lg border border-border bg-background px-3 py-2 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring"
            >
                <Icon size={20} color={isShown ? color : mutedColor} />
                <Text
                    className={`min-w-0 flex-1 text-base ${isShown ? 'text-foreground' : 'text-muted-foreground'}`}
                >
                    {app.label}
                </Text>
                <Mark size={20} color={isShown ? color : mutedColor} />
            </Pressable>
        </View>
    )
}
