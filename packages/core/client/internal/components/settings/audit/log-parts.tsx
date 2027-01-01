// The parts that the two tabs of the audit log have in common.
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { View } from 'react-native'

const TIME: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }

/** The time in the zone and the language of the device. */
export const timeText = (at: number) => new Date(at).toLocaleString(undefined, TIME)

/**
 * The user with this id, and the name to show. The row of a deleted user keeps its name, and loses the email. The name
 * that the log kept shows while the row is not there, or has no name.
 */
export function usePerson(id: string | null, keptName?: string | null) {
    const { record, isLoading } = useRecord(useUsers(), id)
    const name = record?.name || keptName || record?.email || nameless(id, isLoading)
    return { record, name }
}

/** An id with no name and no email is a deleted user who had no name. With no id, the server did not find the person. */
function nameless(id: string | null, isLoading: boolean) {
    if (id === null) return 'Unknown person'
    return isLoading ? '…' : 'Deleted person'
}

/** The box of a row in a list, whose first and last rows have the round corners. */
export const rowBox = (isFirst: boolean, isLast: boolean) =>
    `border-x border-t border-border bg-surface ${isFirst ? 'rounded-t-xl' : ''} ${isLast ? 'rounded-b-xl border-b' : ''}`

interface MoreButtonProps {
    isVisible: boolean
    isLoading?: boolean
    label: string
    testID: string
    onPress: () => void
}

/** The way to older rows, below a list. */
export function MoreButton({ isVisible, isLoading = false, ...rest }: MoreButtonProps) {
    const { label, testID, onPress } = rest
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <View className="min-h-14 items-center justify-center">
            <Button
                variant="outline"
                size="sm"
                className={touchTarget}
                // Not disabled: a browser takes the focus from a disabled button
                onPress={isLoading ? undefined : onPress}
                testID={testID}
            >
                <ButtonText>{isLoading ? 'Loading…' : label}</ButtonText>
            </Button>
        </View>
    )
}
