import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { getIcon } from '@tinycld/core/client/internal/components/workspace/package-icon-map'
import { useHiddenApps } from '@tinycld/core/client/internal/lib/use-hidden-apps'
import { type NavPackage, useSortedPackages } from '@tinycld/core/client/lib/packages'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { PressableChoice } from '@tinycld/core/client/ui/choice'
import { Square, SquareCheckBig } from 'lucide-react-native'
import { Text, View } from 'react-native'

/** Why the terms keep an app closed: nobody accepted them, or the app cannot read them. */
export type TermsBlock = 'pending' | 'unreadable'

const BLOCK_TEXT: Record<TermsBlock, string> = {
    pending: 'This app has terms. Press to read them.',
    unreadable: 'The terms of this app cannot be read. Tell your administrator.',
}

interface AppListProps {
    /**
     * The apps that their terms keep closed. Without it, a card tells only if the owner hides the app, and the terms have
     * a page of their own.
     */
    blocked?: ReadonlyMap<string, TermsBlock>
    /** Opens the terms of an app of `blocked`. */
    onOpenTerms?: (name: string) => void
}

const NOTHING_BLOCKED: ReadonlyMap<string, TermsBlock> = new Map()

/** One card for each installed app: a checked one shows. Only for the owner, whom the server lets change it. */
export function AppList({ blocked = NOTHING_BLOCKED, onOpenTerms }: AppListProps) {
    const apps = useSortedPackages()
    const { hidden, isReady, isError, retry, setHidden } = useHiddenApps()
    if (apps.length === 0) return <ListMessage text="No apps are installed." />
    // No cards: a card would say that a hidden app shows
    if (isError || !isReady) {
        return <LoadingOrFailure testID="app-list-failure" isError={isError} onRetry={retry} />
    }
    const cards = apps.map(app => {
        const name = app.package
        const block = blocked.get(name)
        const isShown = block === undefined && !hidden.has(name)
        return (
            <AppCard
                key={name}
                app={app}
                isShown={isShown}
                block={block}
                onPress={() => (block ? onOpenTerms?.(name) : setHidden(name, isShown))}
            />
        )
    })
    return (
        <View role="group" accessibilityLabel="Apps that show" className="flex-row flex-wrap p-2.5">
            {cards}
        </View>
    )
}

interface AppCardProps {
    app: NavPackage
    isShown: boolean
    block: TermsBlock | undefined
    onPress: () => void
}

function AppCard({ app, isShown, block, onPress }: AppCardProps) {
    const color = useThemeColor('foreground')
    const mutedColor = useThemeColor('muted-foreground')
    const Icon = getIcon(app.icon)
    const Mark = isShown ? SquareCheckBig : Square
    return (
        <View className="w-full p-1.5 md:w-1/2">
            <PressableChoice
                testID={`setup-app-${app.package}`}
                kind="checkbox"
                isChecked={isShown}
                isDisabled={block === 'unreadable'}
                accessibilityLabel={app.label}
                accessibilityHint={block && BLOCK_TEXT[block]}
                onPress={onPress}
                className="min-h-14 flex-row items-center gap-3 rounded-lg border border-border bg-background px-3 py-2"
            >
                <Icon size={20} color={isShown ? color : mutedColor} />
                <View className="min-w-0 flex-1">
                    <Text
                        className={`text-base ${isShown ? 'text-foreground' : 'text-muted-foreground'}`}
                    >
                        {app.label}
                    </Text>
                    <BlockText block={block} />
                </View>
                <Mark size={20} color={isShown ? color : mutedColor} />
            </PressableChoice>
        </View>
    )
}

function BlockText({ block }: { block: TermsBlock | undefined }) {
    if (block === undefined) return null
    return <Text className="text-sm text-muted-foreground">{BLOCK_TEXT[block]}</Text>
}
