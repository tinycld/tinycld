import { SortableDragHandle, SortableList } from '@tinycld/core/client/components/SortableList'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { getIcon } from '@tinycld/core/client/internal/components/workspace/package-icon-map'
import { useOpenApps } from '@tinycld/core/client/internal/lib/closed-packages'
import { mergeOrder } from '@tinycld/core/client/internal/lib/package-order'
import { useSavedPackageOrder } from '@tinycld/core/client/internal/lib/use-saved-package-order'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { type NavPackage, useSortedPackages } from '@tinycld/core/client/lib/packages'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import { RotateCcw } from 'lucide-react-native'
import { Text, View } from 'react-native'

const keyOf = (entry: NavPackage) => entry.package
const labelOf = (entry: NavPackage) => entry.label

/**
 * The order of the apps in the rail and the tab bar. With fewer than two apps there is nothing to put in order. A hidden
 * app is not in the list, and `mergeOrder` keeps its saved place for the day it comes back.
 */
export function AppOrder() {
    const apps = useOpenApps()
    const installed = useSortedPackages().map(keyOf)
    const { names, setNames, isReady, isError, retry } = useSavedPackageOrder()
    const save = (order: NavPackage[]) => setNames(mergeOrder(names, installed, order.map(keyOf)))
    if (apps.length < 2) return null
    return (
        <SettingsGroup title="Order of the apps">
            <Text className="px-4 pt-3.5 text-sm text-muted-foreground">
                Drag an app, or use its arrows, to change its place in the sidebar and in the tab
                bar of a phone.
            </Text>
            <LoadFailure testID="app-order-failure" isVisible={isError} onRetry={retry} />
            <SortableList
                data={apps}
                keyExtractor={keyOf}
                labelOf={labelOf}
                onReorder={save}
                renderItem={({ item }) => <AppRow entry={item} isDisabled={!isReady} />}
            />
            <ResetButton isVisible={names.length > 0} onPress={() => setNames([])} />
        </SettingsGroup>
    )
}

function AppRow({ entry, isDisabled }: { entry: NavPackage; isDisabled: boolean }) {
    const color = useThemeColor('foreground')
    const Icon = getIcon(entry.icon)
    return (
        <View className="min-h-12 flex-row items-center gap-3 bg-surface px-4 py-1">
            <SortableDragHandle testID={`app-order-${entry.package}`} disabled={isDisabled} />
            <Icon size={20} color={color} />
            <Text className="flex-1 text-base text-foreground">{entry.label}</Text>
        </View>
    )
}

function ResetButton({ isVisible, onPress }: { isVisible: boolean; onPress: () => void }) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <Button
            testID="app-order-reset"
            variant="outline"
            size="sm"
            onPress={onPress}
            className={`m-4 self-start ${touchTarget}`}
        >
            <ButtonIcon as={RotateCcw} />
            <ButtonText>Reset to Default</ButtonText>
        </Button>
    )
}
