import type { OperatorPackage } from '@ferrobase/client/operator'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { permissionTexts } from '@tinycld/core/client/internal/lib/operator/package-history'
import { useOperatorRead } from '@tinycld/core/client/internal/lib/operator/use-operator'
import { Text, View } from 'react-native'

const ORIGINS = { app: 'Comes with the server', operator: 'Installed here' }

export function InstalledAppList() {
    return (
        <SettingsGroup title="Apps">
            <Apps />
        </SettingsGroup>
    )
}

function Apps() {
    const { data, isError, refetch } = useOperatorRead('packages', operator => operator.packages())
    if (data === undefined) {
        return (
            <LoadingOrFailure
                testID="installed-apps-failure"
                what="value"
                isError={isError}
                onRetry={() => void refetch()}
            />
        )
    }
    return data.packages.map(found => <AppRow key={found.name} found={found} />)
}

function AppRow({ found }: { found: OperatorPackage }) {
    const { name, version, origin, state, grants } = found
    const permissions = permissionTexts(grants).map(line => (
        <Text key={line} className="text-sm text-muted-foreground">
            {line}
        </Text>
    ))
    return (
        <View testID="installed-app" className="gap-1 p-4">
            <View className="flex-row flex-wrap justify-between gap-2">
                <Text className="text-base text-foreground">{name}</Text>
                <Text className="text-sm text-foreground">{version}</Text>
            </View>
            <Text className="text-sm text-muted-foreground">{ORIGINS[origin]}</Text>
            <Inactive isVisible={state === 'inactive'} />
            {permissions}
        </View>
    )
}

function Inactive({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-sm text-foreground">Not active</Text>
}
