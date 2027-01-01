import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { OperatorGate } from '@tinycld/core/client/internal/components/settings/OperatorGate'
import {
    MAIL_FIELDS,
    mailCheck,
} from '@tinycld/core/client/internal/components/settings/server-settings/mail-fields'
import { ServerSettingsGroup } from '@tinycld/core/client/internal/components/settings/server-settings/ServerSettingsGroup'

const SENDING_TEXT =
    'While sending is off, no mail goes out. Invitations and links show in the app.'

/** How the server sends mail. */
export function MailSendingScreen() {
    return (
        <CoreSettingsScreen id="system-mail" title="Mail sending" help="core:mail-sending">
            <OperatorGate groups={['settings:mail', 'secrets:mail']}>
                <ServerSettingsGroup
                    title="Mail server"
                    lead={SENDING_TEXT}
                    name="mail"
                    fields={MAIL_FIELDS}
                    check={mailCheck}
                />
            </OperatorGate>
        </CoreSettingsScreen>
    )
}
