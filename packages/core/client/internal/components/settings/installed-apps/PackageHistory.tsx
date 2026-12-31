import { timeText } from '@tinycld/core/client/internal/components/settings/audit/log-parts'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { operationText } from '@tinycld/core/client/internal/lib/operator/package-history'
import { useOperatorPages } from '@tinycld/core/client/internal/lib/operator/use-operator'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

const PAGE = 20

function usePackageHistory() {
    const read = useOperatorPages('package-ops', (operator, before) =>
        operator.packageOps({ before, limit: PAGE })
    )
    return {
        operations: read.data?.pages.flatMap(page => page.ops.map(operationText)),
        // Of the first page, or of a later one
        isError: read.isError,
        retry: () => void (read.isFetchNextPageError ? read.fetchNextPage() : read.refetch()),
        hasMore: read.hasNextPage,
        isReading: read.isFetching,
        readMore: () => void read.fetchNextPage(),
    }
}

export function PackageHistory() {
    return (
        <SettingsGroup title="History">
            <History />
        </SettingsGroup>
    )
}

function History() {
    const { operations, isError, retry, hasMore, isReading, readMore } = usePackageHistory()
    return (
        <>
            <Waiting
                isVisible={operations === undefined || isError}
                isError={isError}
                onRetry={retry}
            />
            <NoOperation isVisible={operations?.length === 0} />
            {operations?.map(operation => (
                <Operation key={operation.id} operation={operation} />
            ))}
            <More isVisible={hasMore && !isError} isReading={isReading} onPress={readMore} />
        </>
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
            testID="package-operations-failure"
            what="value"
            isError={isError}
            onRetry={onRetry}
        />
    )
}

function NoOperation({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text className="p-4 text-sm text-muted-foreground">
            No app was installed or changed yet.
        </Text>
    )
}

function Operation({ operation }: { operation: ReturnType<typeof operationText> }) {
    const { title, state, at, actor, changes, problem } = operation
    return (
        <View testID="package-operation" className="gap-1 p-4">
            <View className="flex-row flex-wrap justify-between gap-2">
                <Text className="text-base text-foreground">{title}</Text>
                <Text className="text-sm text-foreground">{state}</Text>
            </View>
            <Text className="text-sm text-muted-foreground">{timeText(at)}</Text>
            <Line text={actor} />
            {changes.map(line => (
                <Text key={line} className="text-sm text-foreground">
                    {line}
                </Text>
            ))}
            <Line text={problem} />
        </View>
    )
}

function Line({ text }: { text: string | undefined }) {
    if (text === undefined) return null
    return <Text className="text-sm text-muted-foreground">{text}</Text>
}

interface MoreProps {
    isVisible: boolean
    isReading: boolean
    onPress: () => void
}

function More({ isVisible, isReading, onPress }: MoreProps) {
    const touchHeight = useCoarsePointer() ? 'min-h-11' : ''
    if (!isVisible) return null
    return (
        <View className="p-4">
            <Button
                testID="package-operations-more"
                variant="outline"
                isDisabled={isReading}
                onPress={onPress}
                className={`self-start ${touchHeight}`}
            >
                <ButtonText>{isReading ? 'Loading…' : 'Show older'}</ButtonText>
            </Button>
        </View>
    )
}
