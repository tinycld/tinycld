import { SetupContinueButton } from '@tinycld/core/client/components/setup/wizard/SetupContinueButton'
import { StepHeading } from '@tinycld/core/client/components/setup/wizard/StepHeading'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import {
    MAIL_FIELDS,
    mailCheck,
} from '@tinycld/core/client/internal/components/settings/server-settings/mail-fields'
import { ServerSettingsForm } from '@tinycld/core/client/internal/components/settings/server-settings/ServerSettingsForm'
import { useServerSettings } from '@tinycld/core/client/internal/components/settings/server-settings/use-server-settings'
import { MailSenders } from '@tinycld/core/client/internal/components/setup/steps/MailSenders'
import { storedValueOf } from '@tinycld/core/client/internal/lib/operator/server-form'
import { holdsGroup } from '@tinycld/core/client/internal/lib/operator/setting-state'
import { useOperatorGroups } from '@tinycld/core/client/internal/lib/operator/use-operator'
import type { SetupStepProps } from '@tinycld/core/client/lib/setup/types'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { View } from 'react-native'

const STARTS_TEXT =
    'Mail starts after the server restarts. Until then, the Team step gives you a link for each invite.'

/** The same inputs as the settings have, with fewer words. */
const FIELDS = MAIL_FIELDS.map(({ hint, ...field }) => field)

/** Only for a user who can turn mail on: the step asks for nothing that the app cannot save. */
export function useIsStepVisible(): boolean | undefined {
    const { isAdmin, isReady, isError } = useCurrentRole()
    const held = useOperatorGroups()
    const isAllowed =
        holdsGroup(held.groups, 'settings:mail') && holdsGroup(held.groups, 'secrets:mail')
    const settings = useServerSettings({ isEnabled: isAllowed })
    if (isError) return false
    if (!isReady) return undefined
    if (!isAdmin) return false
    // A failed read must not let the setup wait with no end
    if (!held.isKnown) return held.isError ? false : undefined
    if (!isAllowed) return false
    if (!settings.entries) return settings.isError ? false : undefined
    return settings.entries.some(({ key, writable }) => key === 'mail.transport' && writable)
}

export default function EmailStep({ next }: SetupStepProps) {
    return (
        <View>
            <StepHeading
                title="Email"
                lead="Invitations can go out by mail. Without it, the app shows each link, and you give it to the person."
                helpTopic="core:mail-sending"
            />
            <MailSenders />
            <MailForm next={next} />
        </View>
    )
}

function MailForm({ next }: { next: () => void }) {
    const { entries, readAt, isError, retry } = useServerSettings()
    if (entries === undefined) {
        return (
            <LoadingOrFailure
                testID="setup-mail-failure"
                what="value"
                isError={isError}
                onRetry={retry}
            />
        )
    }
    const transport = entries.find(({ key }) => key === 'mail.transport')
    const isStarting = !!transport?.pending && storedValueOf(transport) === 'smtp'
    return (
        <ServerSettingsForm
            name="mail"
            fields={FIELDS}
            check={mailCheck}
            entries={entries}
            readAt={readAt}
            pendingText={isStarting ? STARTS_TEXT : undefined}
            // With no change, Continue writes nothing. After a save the step stays, to say when mail starts
            actions={form => (
                <SetupContinueButton
                    onPress={form.isDirty ? form.save : next}
                    isDisabled={form.isSaving}
                />
            )}
        />
    )
}
