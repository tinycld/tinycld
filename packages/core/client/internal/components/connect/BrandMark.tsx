import { Text, View } from 'react-native'

const SERIF = { fontFamily: 'Georgia' }

export function BrandMark({ name }: { name: string }) {
    return (
        <View className="flex-row items-center gap-2.5">
            <View className="h-9 w-9 items-center justify-center rounded-[10px] bg-foreground">
                <Text className="text-lg font-bold text-background" style={SERIF}>
                    {name.charAt(0).toUpperCase()}
                </Text>
                <View className="absolute top-[5px] right-[5px] h-1.5 w-1.5 rounded-full bg-primary" />
            </View>
            <View>
                <Text className="text-[15px] font-semibold text-foreground" style={SERIF}>
                    {name}
                </Text>
                <Text className="mt-px text-[9px] font-semibold tracking-[1.6px] text-muted-foreground">
                    YOUR DATA, AT HOME
                </Text>
            </View>
        </View>
    )
}
