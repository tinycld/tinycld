import type { RuleDraft, RuleScope } from '@tinycld/core/client/internal/lib/automation/draft'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { ChoiceGroup } from '@tinycld/core/client/ui/choice'
import { type Control, useController } from '@tinycld/core/client/ui/form'
import { Text, View } from 'react-native'

const SCOPES = [
    { value: 'personal', label: 'Personal' },
    { value: 'org', label: 'Organization' },
] as const satisfies { value: RuleScope; label: string }[]

const HINTS: Record<RuleScope, string> = {
    personal: 'It works on what you can see.',
    org: 'It works for everyone, with the access of the admin who last changed what it does.',
}

/** In place of the choice, when the server can have the rule already. */
export function FixedScope({ scope }: { scope: RuleScope }) {
    const label = SCOPES.find(({ value }) => value === scope)?.label
    return (
        <Text
            accessibilityLiveRegion="polite"
            className="text-sm text-muted-foreground"
            testID="rule-scope-fixed"
        >
            {label}. You cannot change this after a save.
        </Text>
    )
}

interface ScopeChoiceProps {
    control: Control<RuleDraft>
    onValueChange: () => void
}

/** Whose rule a new rule is. It cannot change after the first save. */
export function ScopeChoice({ control, onValueChange }: ScopeChoiceProps) {
    const { field } = useController({ control, name: 'scope' })
    const touchTarget = useTouchTarget()
    const choose = (scope: RuleScope) => {
        field.onChange(scope)
        onValueChange()
    }
    const options = SCOPES.map(({ value, label }) => {
        const isSelected = value === field.value
        return {
            value,
            label,
            testID: `rule-scope-${value}`,
            // The space before the ring: the fill of the chosen one has the color of the ring
            className: `items-center justify-center rounded-md border px-3 py-1.5 web:focus-visible:ring-offset-2 web:focus-visible:ring-offset-background ${touchTarget} ${isSelected ? 'border-primary bg-primary' : 'border-border'}`,
            content: (
                <Text
                    className={`text-sm ${isSelected ? 'text-primary-foreground' : 'text-foreground'}`}
                >
                    {label}
                </Text>
            ),
        }
    })
    return (
        <View className="gap-1.5">
            <ChoiceGroup
                label="Whose rule"
                options={options}
                value={field.value}
                onChoose={choose}
                // The choice is only in the form until the save
                arrowKeys="choose"
                className="flex-row gap-1.5"
            />
            <Text className="text-xs text-muted-foreground">{HINTS[field.value]}</Text>
        </View>
    )
}
