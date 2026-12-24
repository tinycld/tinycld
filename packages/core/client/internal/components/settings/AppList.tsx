import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { getIcon } from '@tinycld/core/client/internal/components/workspace/package-icon-map'
import { pressOnSpace } from '@tinycld/core/client/internal/lib/press-on-space'
import { useHiddenApps } from '@tinycld/core/client/internal/lib/use-hidden-apps'
import { choiceA11y } from '@tinycld/core/client/lib/a11y-state'
import { type NavPackage, useSortedPackages } from '@tinycld/core/client/lib/packages'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Square, SquareCheckBig } from 'lucide-react-native'
import { Pressable, type PressableProps, Text, View } from 'react-native'

/** One card for each installed app: a checked one shows. Only for the owner, whom the server lets change it. */
export function AppList() {
    const apps = useSortedPackages()
    const { hidden, isReady, isError, retry, setHidden } = useHiddenApps()
    if (apps.length === 0) return <ListMessage text="No apps are installed." />
    const cards = apps.map(app => {
        const isShown = !hidden.has(app.package)
        return (
            <AppCard
                key={app.package}
                app={app}
                isShown={isShown}
                isDisabled={!isReady}
                onPress={() => setHidden(app.package, isShown)}
            />
        )
    })
    return (
        <>
            <LoadFailure testID="app-list-failure" isVisible={isError} onRetry={retry} />
            <View
                role="group"
                accessibilityLabel="Apps that show"
                className="flex-row flex-wrap p-2.5"
            >
                {cards}
            </View>
        </>
    )
}

interface AppCardProps {
    app: NavPackage
    isShown: boolean
    isDisabled: boolean
    onPress: () => void
}

function AppCard({ app, isShown, isDisabled, onPress }: AppCardProps) {
    const color = useThemeColor('foreground')
    const mutedColor = useThemeColor('muted-foreground')
    const Icon = getIcon(app.icon)
    const Mark = isShown ? SquareCheckBig : Square
    const onKeyDown: PressableProps['onKeyDown'] = event => {
        if (!isDisabled) pressOnSpace(event, onPress)
    }
    return (
        <View className="w-full p-1.5 md:w-1/2">
            <Pressable
                testID={`setup-app-${app.package}`}
                {...choiceA11y('checkbox', isShown, isDisabled)}
                accessibilityLabel={app.label}
                disabled={isDisabled}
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
