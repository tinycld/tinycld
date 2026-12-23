import {
    type ClassifierFormProps,
    useClassifierForm,
} from '@tinycld/core/client/internal/components/settings/classifier/use-classifier-form'
import { useClassifierUsage } from '@tinycld/core/client/internal/components/settings/classifier/use-classifier-usage'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { FormErrorSummary, TextInput } from '@tinycld/core/client/ui/form'
import { Text, View } from 'react-native'

/** The budget of a month and the two limits of the confidence. */
export function LimitsSection(props: ClassifierFormProps) {
    const { control, canSave, rootErrors, clearRefusal, submit } = useClassifierForm(props)
    const touchHeight = useCoarsePointer() ? 'min-h-11' : ''
    const input = {
        control,
        keyboardType: 'decimal-pad',
        autoCorrect: false,
        onValueChange: clearRefusal,
        onSubmitEditing: submit,
    } as const
    return (
        <>
            <SettingsGroup title="Spend of this month">
                <MonthSpend budgetUsd={Number(props.stored.budgetUsd)} />
            </SettingsGroup>
            <SettingsGroup title="Limits">
                <View className="p-4">
                    <FormErrorSummary
                        testID="classifier-error"
                        errors={rootErrors}
                        title={null}
                        isEnabled
                    />
                    <TextInput
                        {...input}
                        name="budgetUsd"
                        label="Budget for a month (USD)"
                        hint="At this limit, classification stops until the next month."
                        testID="classifier-budget"
                    />
                    <TextInput
                        {...input}
                        name="fullThreshold"
                        label="Send the full text below this confidence"
                        hint="From 0 to 1. The first request has only details such as the sender and the subject."
                        testID="classifier-full-threshold"
                    />
                    <TextInput
                        {...input}
                        name="autoActionThreshold"
                        label="Act automatically from this confidence"
                        hint="From 0.5 to 1. Below it, an app does not act by itself, for example archive a mail."
                        testID="classifier-auto-action-threshold"
                    />
                    <ServerActionButton
                        testID="classifier-save"
                        accessibilityLabel="Save the limits"
                        isDisabled={!canSave}
                        onPress={submit}
                        className={`self-start ${touchHeight}`}
                    >
                        <ButtonText>Save</ButtonText>
                    </ServerActionButton>
                </View>
            </SettingsGroup>
        </>
    )
}

/** About the estimate of the largest request, in USD. With less than this left, the server refuses the larger requests. */
const LARGEST_REQUEST = 0.0003

function MonthSpend({ budgetUsd }: { budgetUsd: number }) {
    const { costUsd, calls, isKnown, isError, retry } = useClassifierUsage()
    if (isError) {
        return (
            <LoadFailure testID="classifier-usage-failure" what="value" isVisible onRetry={retry} />
        )
    }
    if (!isKnown) return null
    const count = calls === 1 ? '1 call' : `${calls} calls`
    return (
        <View className="gap-1 p-4">
            <Text testID="classifier-month-spend" className="text-base text-foreground">
                {`$${costUsd.toFixed(4)} of $${budgetUsd.toFixed(2)}, ${count}`}
            </Text>
            <BudgetUsed isVisible={costUsd + LARGEST_REQUEST > budgetUsd} />
        </View>
    )
}

function BudgetUsed({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text testID="classifier-budget-used" className="text-sm text-destructive">
            The budget of this month is used. Classification starts again in the next month, or when
            you save a larger budget.
        </Text>
    )
}
