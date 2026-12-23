import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { log } from '@tinycld/core/client/lib/logger'
import { usePackages } from '@tinycld/core/client/lib/packages'
import { getResolvedAddress } from '@tinycld/core/client/lib/server-address'
import type { ReactNode } from 'react'
import { Linking, Pressable, ScrollView, Text, View } from 'react-native'

const PRIVACY_URL = 'https://tinycld.org/privacy'
const SOURCE_URL = 'https://github.com/tinycld/tinycld'

export function AboutScreen() {
    const packages = usePackages()
    const version = packages.find(entry => entry.name === 'core')?.version ?? 'unknown'
    const features = packages.filter(entry => entry.name !== 'core')
    return (
        <CoreSettingsScreen id="account-about" title="About">
            <ScrollView contentContainerClassName="p-4">
                <View className="w-full max-w-[640px] gap-6 self-center">
                    <Box>
                        <Row
                            testID="about-server"
                            label="Server"
                            value={getResolvedAddress() ?? 'Not connected'}
                        />
                        <Row testID="about-version" label="Version" value={version} />
                        <ExternalLink label="Privacy policy" url={PRIVACY_URL} />
                        <ExternalLink label="Source code (AGPL-3.0)" url={SOURCE_URL} />
                    </Box>
                    <IncludedPackages features={features} />
                </View>
            </ScrollView>
        </CoreSettingsScreen>
    )
}

function IncludedPackages({ features }: { features: ReturnType<typeof usePackages> }) {
    if (features.length === 0) return null
    const rows = features.map(({ name, version }) => (
        <Row key={name} testID={`about-package-${name}`} label={name} value={version} />
    ))
    return (
        <View className="gap-2">
            <Text
                accessibilityRole="header"
                className="text-sm font-semibold text-muted-foreground"
            >
                Included packages
            </Text>
            <Box>{rows}</Box>
        </View>
    )
}

function Box({ children }: { children: ReactNode }) {
    return <View className="gap-2 rounded-xl border border-border bg-surface p-4">{children}</View>
}

function Row({ testID, label, value }: { testID: string; label: string; value: string }) {
    return (
        <View testID={testID} className="flex-row items-center justify-between gap-3">
            <Text className="text-sm text-muted-foreground">{label}</Text>
            <Text numberOfLines={1} selectable className="shrink text-sm text-foreground">
                {value}
            </Text>
        </View>
    )
}

function ExternalLink({ label, url }: { label: string; url: string }) {
    const open = () => {
        Linking.openURL(url).catch(error => log.error('core.about.link', error, { url }))
    }
    return (
        <Pressable accessibilityRole="link" onPress={open}>
            <Text className="text-sm text-primary">{label}</Text>
        </Pressable>
    )
}
