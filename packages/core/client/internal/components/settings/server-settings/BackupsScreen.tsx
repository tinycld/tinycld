import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { OperatorGate } from '@tinycld/core/client/internal/components/settings/OperatorGate'
import { BackupSets } from '@tinycld/core/client/internal/components/settings/server-settings/BackupSets'
import {
    BACKUP_FIELDS,
    backupCheck,
    backupSecrets,
} from '@tinycld/core/client/internal/components/settings/server-settings/backup-fields'
import { ServerSettingsGroup } from '@tinycld/core/client/internal/components/settings/server-settings/ServerSettingsGroup'
import { holdsGroup } from '@tinycld/core/client/internal/lib/operator/setting-state'
import { useOperatorGroups } from '@tinycld/core/client/internal/lib/operator/use-operator'
import { openHelp } from '@tinycld/core/client/lib/help/open-help'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

const HOURS_TEXT =
    'The server reads the hours in UTC. A set on S3 is encrypted. For S3 with hours, the configuration of the server must have the backup key, FERROBASE_BACKUP_KEY. The app cannot set it or see whether it is there.'

/** The backups of the server: its sets, and for a user with the rights its hours and its place. */
export function BackupsScreen() {
    return (
        <CoreSettingsScreen id="backups" title="Backups" help="core:backups">
            <OperatorGate groups={['backups']}>
                <BackupSets />
                <Commands />
                <BackupSettings />
            </OperatorGate>
        </CoreSettingsScreen>
    )
}

function Commands() {
    return (
        <View className="mb-6 items-start">
            <Text className="text-sm text-muted-foreground">
                To start a backup, to look into a set or to restore one, use a command on the
                server.
            </Text>
            <Button variant="link" className="px-0" onPress={() => openHelp('core:backups')}>
                <ButtonText>Show the commands</ButtonText>
            </Button>
        </View>
    )
}

function BackupSettings() {
    const { groups } = useOperatorGroups()
    const canSet = (['settings:backup', 'secrets:backup'] as const).every(group =>
        holdsGroup(groups, group)
    )
    if (!canSet) return null
    return (
        <ServerSettingsGroup
            title="Hours and place"
            lead={HOURS_TEXT}
            name="backup"
            fields={BACKUP_FIELDS}
            check={backupCheck}
            neededSecrets={backupSecrets}
        />
    )
}
