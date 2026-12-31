import type { WizardSummary } from '@tinycld/core/client/lib/setup/types'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Check, Minus } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'

type Phase = WizardSummary['steps'][number]['phase'] | 'current'

const MARK = 'h-5 w-5 items-center justify-center rounded-full'
const MARK_CLASS: Record<Phase, string> = {
    done: `${MARK} bg-primary`,
    current: `${MARK} border-2 border-primary`,
    skipped: `${MARK} border border-border`,
    todo: `${MARK} border border-border`,
}

const LABEL_CLASS: Record<Phase, string> = {
    done: 'text-sm text-foreground',
    current: 'text-sm font-semibold text-foreground',
    skipped: 'text-sm text-muted-foreground',
    todo: 'text-sm text-muted-foreground',
}

/** What a screen reader says after the name. The present step has `aria-current`, which native does not read. */
const PHASE_TEXT: Record<Phase, string> = {
    done: 'done',
    current: 'present step',
    skipped: 'skipped',
    todo: 'not done',
}

interface StepListProps {
    summary: WizardSummary
    currentStepId: string | null
    /** Opens another step. Leave it out when the user cannot go to one. */
    onOpen?: (id: string) => void
}

/** Each step by its name, in the order of the setup, with its state. */
export function StepList({ summary, currentStepId, onOpen }: StepListProps) {
    const items = summary.steps.map(({ id, label, phase }) => (
        <StepItem
            key={id}
            id={id}
            label={label}
            phase={id === currentStepId ? 'current' : phase}
            onOpen={onOpen}
        />
    ))
    return (
        <View role="list" accessibilityLabel="Steps" className="flex-row flex-wrap gap-x-4">
            {items}
        </View>
    )
}

interface StepItemProps {
    id: string
    label: string
    phase: Phase
    onOpen?: (id: string) => void
}

const ITEM = 'min-h-11 flex-row items-center gap-2'

function StepItem({ id, label, phase, onOpen }: StepItemProps) {
    const name = `${label}, ${PHASE_TEXT[phase]}`
    const content = (
        <>
            <Mark phase={phase} />
            <Text className={LABEL_CLASS[phase]}>{label}</Text>
        </>
    )
    if (phase === 'current' || !onOpen) {
        return (
            // Without `accessible`, native reads the text inside and not the label. The browser does not know it.
            <View
                accessible
                role="listitem"
                aria-current={phase === 'current' ? 'step' : undefined}
                accessibilityLabel={name}
                className={ITEM}
            >
                {content}
            </View>
        )
    }
    return (
        <View role="listitem">
            <Pressable
                testID={`setup-step-link-${id}`}
                accessibilityRole="link"
                accessibilityLabel={name}
                onPress={() => onOpen(id)}
                className={`${ITEM} rounded-md web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
            >
                {content}
            </Pressable>
        </View>
    )
}

function Mark({ phase }: { phase: Phase }) {
    const onPrimary = useThemeColor('primary-foreground')
    const muted = useThemeColor('muted-foreground')
    if (phase === 'done') {
        return (
            <View className={MARK_CLASS.done}>
                <Check size={12} color={onPrimary} strokeWidth={3} />
            </View>
        )
    }
    if (phase === 'skipped') {
        return (
            <View className={MARK_CLASS.skipped}>
                <Minus size={12} color={muted} strokeWidth={3} />
            </View>
        )
    }
    return (
        <View className={MARK_CLASS[phase]}>
            <Dot isVisible={phase === 'current'} />
        </View>
    )
}

function Dot({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <View className="h-2 w-2 rounded-full bg-primary" />
}
