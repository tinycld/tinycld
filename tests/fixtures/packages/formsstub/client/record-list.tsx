import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

interface RecordListProps {
    /** `formsstub-order` or `formsstub-widget`. */
    id: string
    newLabel: string
    records: { id: string; name: string }[]
    onNew: () => void
    onOpen?: (id: string) => void
}

export function RecordList({ id, newLabel, records, onNew, onOpen }: RecordListProps) {
    return (
        <View className="gap-2 items-start">
            <Button variant="outline" onPress={onNew} testID={`${id}-new`}>
                <ButtonText>{newLabel}</ButtonText>
            </Button>
            <View testID={`${id}-list`} className="gap-1 items-start">
                {records.map(record => (
                    <Button
                        key={record.id}
                        variant="link"
                        onPress={() => onOpen?.(record.id)}
                        testID={`${id}-${record.id}`}
                    >
                        <Text className="text-link text-sm">{record.name}</Text>
                    </Button>
                ))}
            </View>
        </View>
    )
}
