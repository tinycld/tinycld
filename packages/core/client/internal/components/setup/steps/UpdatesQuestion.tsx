import { SetupContinueButton } from '@tinycld/core/client/components/setup/wizard/SetupContinueButton'
import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useUpdateForm } from '@tinycld/core/client/internal/components/settings/updates/use-update-form'
import type { UpdateSettings } from '@tinycld/core/client/internal/lib/operator/update-window'
import { Toggle } from '@tinycld/core/client/ui/form'
import { Text, View } from 'react-native'

export const WHAT_THE_SETUP_UPDATES =
    'The server can update the apps that somebody installed on it from npm. It does not update the server itself, the apps that come with the server, or apps from a directory.'

interface UpdatesQuestionProps {
    settings: UpdateSettings
    /** With apps above it, the question needs its own lead text: the one of the step is about them. */
    hasLead: boolean
    next: () => void
}

/**
 * Whether apps update by themselves, and the Continue of the step, which saves the answer. It has no hours: the settings
 * have them. With no change, Continue writes nothing.
 */
export function UpdatesQuestion({ settings, hasLead, next }: UpdatesQuestionProps) {
    const form = useUpdateForm(settings, { checksTimes: false, onSaved: next })
    return (
        <View className="mt-4">
            <Lead isVisible={hasLead} />
            <Toggle
                control={form.control}
                name="auto"
                label="Update apps automatically"
                hint="You can set the time in Settings → Automatic updates."
                testID="setup-updates-auto"
            />
            <Refusal message={form.refusal} />
            <SetupContinueButton
                // After a refused zone, the step must not hold the setup: its text says where to choose one
                onPress={form.isDirty && !form.isZoneRefused ? form.save : next}
                isDisabled={form.isSaving}
            />
            {form.proofDialog}
        </View>
    )
}

function Lead({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="mb-3 text-sm text-muted-foreground">{WHAT_THE_SETUP_UPDATES}</Text>
}
