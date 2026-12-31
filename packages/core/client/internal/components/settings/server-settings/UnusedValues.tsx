// The stored values that the last start of the server left out. Each start tries them again, and the
// form compares with them, so the normal save corrects or removes each one.
import type { OperatorSetting } from '@ferrobase/client/operator'
import { Text } from 'react-native'

export function UnusedValues({ entries }: { entries: readonly OperatorSetting[] }) {
    // Also after a save of only a secret, when no other text says to restart
    const isVisible = entries.some(entry => entry.writable && entry.stored?.ignored)
    if (!isVisible) return null
    return (
        <Text className="mb-3 text-sm text-foreground">
            At its last start, the server did not use some stored values. Each start tries them
            again. Correct what is wrong, and then restart the server. When nothing is wrong now,
            for example after an outage, a restart is enough.
        </Text>
    )
}
