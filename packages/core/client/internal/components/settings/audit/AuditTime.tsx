import { useAuditTime } from '@tinycld/core/client/internal/components/settings/audit/use-audit-time'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { type PickItem, PickMenu } from '@tinycld/core/client/ui/pick-menu'
import {
    AUDIT_TIME_LABELS,
    AUDIT_TIMES,
    type AuditTime as Time,
} from '@tinycld/core/shared/internal/lib/audit-time'
import { Text, View } from 'react-native'

/** How long the log keeps a change. An owner can set it here. */
export function AuditTime() {
    const audit = useAuditTime()
    const { isOwner } = useCurrentRole()
    const { time, question } = audit
    if (audit.isError) {
        return (
            <LoadFailure
                testID="audit-time-failure"
                text="The time that the log keeps changes did not load."
                isVisible
                onRetry={() => void audit.reload()}
            />
        )
    }
    // Before the row is there, each time would be a guess
    if (!audit.isReady) return null
    return (
        <View className="flex-row flex-wrap items-center gap-3 pb-3">
            <Text testID="audit-time-line" className="min-w-40 flex-1 text-sm text-foreground">
                {lineOf(time)}
            </Text>
            <ChangeMenu
                isVisible={isOwner}
                time={time}
                isDisabled={!audit.canChange}
                onChoose={audit.choose}
            />
            <ConfirmDialog
                isOpen={question.isOpen}
                onClose={audit.closeQuestion}
                onConfirm={audit.confirm}
                title="Keep changes for a shorter time"
                message={`Within a day, the app deletes the changes that are older than ${AUDIT_TIME_LABELS[question.time]}. You cannot get them back.`}
                confirmLabel="Delete older changes"
                isDestructive
            />
        </View>
    )
}

function lineOf(time: Time | null) {
    if (time === null) return 'The stored time is not valid, so the log deletes nothing.'
    if (time === 'never') return 'The log keeps all changes.'
    return `The log keeps changes for ${AUDIT_TIME_LABELS[time]}.`
}

interface ChangeMenuProps {
    isVisible: boolean
    time: Time | null
    isDisabled: boolean
    onChoose: (next: Time) => void
}

function ChangeMenu({ isVisible, time, isDisabled, onChoose }: ChangeMenuProps) {
    if (!isVisible) return null
    const items: PickItem[] = AUDIT_TIMES.map(choice => ({
        id: String(choice),
        label: AUDIT_TIME_LABELS[choice],
        isSelected: choice === time,
        onSelect: () => onChoose(choice),
    }))
    return (
        <PickMenu
            size="touch"
            label="Change"
            purpose="Time of the log"
            items={items}
            isDisabled={isDisabled}
            testID="audit-time"
        />
    )
}
