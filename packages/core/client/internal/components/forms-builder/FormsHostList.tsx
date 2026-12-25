import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import { Pressable, Text, View } from 'react-native'

export interface FormsHostListProps {
    hosts: readonly FormHost[]
    onPick: (hostKey: string) => void
}

function HostRow({ host, onPick }: { host: FormHost; onPick: (hostKey: string) => void }) {
    return (
        <Pressable
            onPress={() => onPick(host.key)}
            className="py-3 border-b border-border"
            accessibilityRole="button"
            testID={`forms-host-${host.key}`}
        >
            <Text className="text-foreground">{host.label}</Text>
            <Text className="text-xs text-muted-foreground">{host.packageName}</Text>
        </Pressable>
    )
}

export function FormsHostList({ hosts, onPick }: FormsHostListProps) {
    const rows = hosts.map(host => <HostRow key={host.key} host={host} onPick={onPick} />)
    return <View>{rows}</View>
}
