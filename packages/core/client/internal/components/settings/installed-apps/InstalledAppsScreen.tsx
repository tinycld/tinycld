import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { InstalledAppList } from '@tinycld/core/client/internal/components/settings/installed-apps/InstalledAppList'
import { PackageHistory } from '@tinycld/core/client/internal/components/settings/installed-apps/PackageHistory'
import { OperatorGate } from '@tinycld/core/client/internal/components/settings/OperatorGate'
import { useRefreshOperator } from '@tinycld/core/client/internal/lib/operator/use-operator'
import { useFocusEffect } from 'one'
import { Text } from 'react-native'

/** The packages of the server and what was done with them. The screen changes nothing. */
export function InstalledAppsScreen() {
    const refresh = useRefreshOperator()
    // On native the screen stays below the next one, and a command on the server changes the apps
    useFocusEffect(() => {
        void refresh()
    }, [refresh])
    return (
        <CoreSettingsScreen
            id="system-packages"
            title="Installed apps"
            help="core:installing-packages"
        >
            <OperatorGate groups={['packages']}>
                <Text className="mb-4 text-sm text-muted-foreground">
                    Apps are installed and removed with commands on the server.
                </Text>
                <InstalledAppList />
                <PackageHistory />
            </OperatorGate>
        </CoreSettingsScreen>
    )
}
