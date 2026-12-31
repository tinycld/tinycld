import { timeText } from '@tinycld/core/client/internal/components/settings/audit/log-parts'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { lastUpdateOf } from '@tinycld/core/client/internal/lib/operator/last-update'
import { useOperatorRead } from '@tinycld/core/client/internal/lib/operator/use-operator'
import { Text, View } from 'react-native'

/** The runs of the group `packages`, the newest first. A failure here leaves the settings above as they are. */
function useLastUpdate() {
    const { data, isSuccess, isError, refetch } = useOperatorRead('runs', async operator => {
        const { runs } = await operator.runs({ group: 'packages' })
        return runs
    })
    return {
        last: isSuccess ? lastUpdateOf(data) : undefined,
        isError,
        retry: () => void refetch(),
    }
}

export function LastUpdate() {
    return (
        <SettingsGroup title="Last update">
            <LastUpdateBody />
        </SettingsGroup>
    )
}

function LastUpdateBody() {
    const { last, isError, retry } = useLastUpdate()
    if (last === undefined) {
        return (
            <LoadingOrFailure
                testID="updates-last-failure"
                what="value"
                isError={isError}
                onRetry={retry}
            />
        )
    }
    if (last === null) {
        return (
            <Text testID="updates-none" className="p-4 text-sm text-muted-foreground">
                The server has not updated apps yet.
            </Text>
        )
    }
    return (
        <View testID="updates-last" className="gap-2 p-4">
            <Text className="text-base text-foreground">{last.status}</Text>
            <Text className="text-sm text-muted-foreground">{timeText(last.at)}</Text>
            <Lines title="Apps" lines={last.packages} />
            <Lines title="Not updated" lines={last.leftOut} />
            <Notes notes={last.notes} />
        </View>
    )
}

function Lines({ title, lines }: { title: string; lines: string[] }) {
    if (lines.length === 0) return null
    return (
        <View className="gap-1">
            <Text className="text-sm font-semibold text-foreground">{title}</Text>
            {lines.map(line => (
                <Text key={line} className="text-sm text-foreground">
                    {line}
                </Text>
            ))}
        </View>
    )
}

function Notes({ notes }: { notes: string[] }) {
    return notes.map(note => (
        <Text key={note} className="text-sm text-foreground">
            {note}
        </Text>
    ))
}
