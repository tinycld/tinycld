import type { BackupSet } from '@ferrobase/client/operator'
import { timeText } from '@tinycld/core/client/internal/components/settings/audit/log-parts'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import {
    useOperatorRead,
    useRefreshOperator,
} from '@tinycld/core/client/internal/lib/operator/use-operator'
import { isRecord } from '@tinycld/core/client/lib/errors'
import { formatBytes, formatTimeAgo } from '@tinycld/core/shared/lib/format-utils'
import { useFocusEffect } from 'one'
import { Text, View } from 'react-native'

const KINDS: Readonly<Record<string, string>> = {
    scheduled: 'Scheduled',
    manual: 'By hand',
    'pre-migration': 'Before a change of the database',
}

/** The refusals of a list that another try does not change. */
const REFUSALS: Readonly<Record<string, string>> = {
    // The only sign of a stored secret that failed at the start, when the owner has saved a new one since
    backup_not_ready:
        'The server makes no scheduled backup now. It needs the backup key and a correct S3 secret, and then a restart.',
    unavailable_here: 'This server cannot show this list in the app.',
}

const refusalOf = (error: unknown) =>
    isRecord(error) && typeof error.code === 'string' ? REFUSALS[error.code] : undefined

/** The sets of the place of the backups, and the sets that the server made before a change of its database. */
function useBackupSets() {
    const target = useOperatorRead('backups.target', operator => operator.backups('target'))
    const before = useOperatorRead('backups.pre-migration', operator =>
        operator.backups('pre-migration')
    )
    const reads = [target, before]
    const sets = reads.flatMap(read => read.data?.sets ?? [])
    sets.sort((a, b) => b.at - a.at)
    const failed = reads.find(read => read.isError)
    const refresh = useRefreshOperator()
    // On native the screen stays below the next one, and the server makes sets meanwhile
    useFocusEffect(() => {
        void refresh()
    }, [refresh])
    return {
        sets,
        // A read that fails after a good one keeps its old list, which can be without the newest set
        placed: target.isError ? undefined : target.data?.sets,
        isPending: reads.some(read => read.isPending),
        refusals: [...new Set(reads.map(read => refusalOf(read.error)))].filter(
            text => text !== undefined
        ),
        isFailure: failed !== undefined && refusalOf(failed.error) === undefined,
        retry: () => {
            for (const read of reads) void read.refetch()
        },
    }
}

export function BackupSets() {
    const { sets, placed, isPending, refusals, isFailure, retry } = useBackupSets()
    const notes = refusals.map(text => (
        <Text key={text} className="p-4 text-sm text-foreground">
            {text}
        </Text>
    ))
    const rows = sets.map(set => <SetRow key={`${set.kind}-${set.id}`} set={set} />)
    return (
        <SettingsGroup title="Sets">
            {notes}
            <Waiting isVisible={isPending || isFailure} isError={isFailure} onRetry={retry} />
            <LastBackup sets={placed} />
            {rows}
        </SettingsGroup>
    )
}

interface WaitingProps {
    isVisible: boolean
    isError: boolean
    onRetry: () => void
}

function Waiting({ isVisible, isError, onRetry }: WaitingProps) {
    if (!isVisible) return null
    return (
        <LoadingOrFailure
            testID="backup-sets-failure"
            what="value"
            isError={isError}
            onRetry={onRetry}
        />
    )
}

const OLD_MS = 7 * 86_400_000

/**
 * The age of the newest set in the place of the backups. A set from before a change of the database does not count: it
 * stays on the disk of the server, and most have no files. Nothing shows while the list is not known.
 */
function LastBackup({ sets }: { sets: readonly BackupSet[] | undefined }) {
    if (sets === undefined) return null
    const last = Math.max(...sets.map(set => set.at))
    const isOld = Date.now() - last > OLD_MS
    const text = sets.length === 0 ? 'No backup yet.' : `Last backed up ${formatTimeAgo(last)}`
    return (
        <View testID="backup-last" className={`p-4 ${isOld ? 'bg-warning-soft' : ''}`}>
            <Text
                className={`text-sm ${isOld ? 'text-warning-soft-foreground' : 'text-muted-foreground'}`}
            >
                {isOld && sets.length > 0 ? `${text}, more than 7 days ago.` : text}
            </Text>
        </View>
    )
}

function SetRow({ set }: { set: BackupSet }) {
    return (
        <View testID="backup-set" className="flex-row flex-wrap justify-between gap-2 p-4">
            <View>
                <Text className="text-base text-foreground">{timeText(set.at)}</Text>
                <Text className="text-sm text-muted-foreground">{KINDS[set.kind] ?? set.kind}</Text>
            </View>
            <Text className="text-sm text-foreground">{formatBytes(set.bytes)}</Text>
        </View>
    )
}
