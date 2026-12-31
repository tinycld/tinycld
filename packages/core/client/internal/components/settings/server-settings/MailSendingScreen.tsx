import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { OperatorGate } from '@tinycld/core/client/internal/components/settings/OperatorGate'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import {
    MAIL_FIELDS,
    mailCheck,
} from '@tinycld/core/client/internal/components/settings/server-settings/mail-fields'
import { ServerSettingsForm } from '@tinycld/core/client/internal/components/settings/server-settings/ServerSettingsForm'
import { useServerSettings } from '@tinycld/core/client/internal/components/settings/server-settings/use-server-settings'
import { useRefreshOperator } from '@tinycld/core/client/internal/lib/operator/use-operator'
import { useFocusEffect } from 'one'
import { Text, View } from 'react-native'

const SENDING_TEXT =
    'While sending is off, no mail goes out. Invitations and links show in the app.'

/** How the server sends mail. */
export function MailSendingScreen() {
    return (
        <CoreSettingsScreen id="system-mail" title="Mail sending" help="core:mail-sending">
            <OperatorGate groups={['settings:mail', 'secrets:mail']}>
                <MailSending />
            </OperatorGate>
        </CoreSettingsScreen>
    )
}

function MailSending() {
    const { entries, readAt, isError, retry } = useServerSettings()
    const refresh = useRefreshOperator()
    // On native the screen stays below the next one, and another device can change a value
    useFocusEffect(() => {
        void refresh()
    }, [refresh])
    if (entries === undefined) {
        return (
            <LoadingOrFailure testID="mail-failure" what="page" isError={isError} onRetry={retry} />
        )
    }
    return (
        <SettingsGroup title="Mail server">
            <View className="p-4">
                <Text className="mb-3 text-sm text-muted-foreground">{SENDING_TEXT}</Text>
                <ServerSettingsForm
                    name="mail"
                    fields={MAIL_FIELDS}
                    check={mailCheck}
                    entries={entries}
                    readAt={readAt}
                />
            </View>
        </SettingsGroup>
    )
}
