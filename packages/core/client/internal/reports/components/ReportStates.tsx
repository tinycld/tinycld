import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import type { EmptyAction } from '@tinycld/core/shared/internal/reports/params'
import type { Problem } from '@tinycld/core/shared/internal/reports/types'
import { Text, View } from 'react-native'
import { describeProblem } from '../lib/describe-problem'
import { ActionButton, MessageBody, type StateAction } from './MessageBody'

export function LoadingBody({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View testID="report-loading" className="flex-1">
            <LoadingState />
        </View>
    )
}

interface ProblemsBodyProps {
    isVisible: boolean
    testID: string
    message: string
    problems: Problem[]
    /** A line under the problems, its test id `<testID>-note`. */
    note: string | null
    action: StateAction | null
}

function NoteLine({ testID, note }: { testID: string; note: string | null }) {
    if (!note) return null
    return (
        <Text testID={testID} className="text-center text-sm font-medium text-foreground">
            {note}
        </Text>
    )
}

// A report that cannot run names each missing or invalid part.
export function ProblemsBody({
    isVisible,
    testID,
    message,
    problems,
    note,
    action,
}: ProblemsBodyProps) {
    if (!isVisible) return null
    const lines = problems.map((problem, i) => (
        <Text
            key={problem.path}
            testID={`${testID}-problem-${i}`}
            className="text-sm text-muted-foreground"
        >
            {describeProblem(problem)}
        </Text>
    ))
    return (
        <View testID={testID} accessibilityRole="alert" className="items-center gap-2 p-6">
            <Text
                testID={`${testID}-message`}
                className="text-center text-base font-medium text-foreground"
            >
                {message}
            </Text>
            {lines}
            <NoteLine testID={`${testID}-note`} note={note} />
            <ActionButton action={action} />
        </View>
    )
}

interface EmptyBodyProps {
    isVisible: boolean
    message: string
    action: EmptyAction | null
    onAction: () => void
}

export function EmptyBody({ isVisible, message, action, onAction }: EmptyBodyProps) {
    const button = action
        ? { label: action.label, testID: 'report-empty-action', onPress: onAction }
        : null
    return (
        <MessageBody
            isVisible={isVisible}
            testID="report-empty"
            message={message}
            action={button}
        />
    )
}
