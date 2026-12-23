import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { appBinary } from '@tinycld/core/client/internal/lib/app-binary'
import { usePublicLinks } from '@tinycld/core/client/internal/lib/use-public-links'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { log } from '@tinycld/core/client/lib/logger'
import { usePackages } from '@tinycld/core/client/lib/packages'
import type { ReactNode } from 'react'
import { Linking, Pressable, ScrollView, Text, View } from 'react-native'

export function AboutScreen() {
    return (
        <CoreSettingsScreen id="account-about" title="About" help="core:app-updates">
            <AboutContent />
        </CoreSettingsScreen>
    )
}

function AboutContent() {
    const address = useServerAddress()
    const { privacyUrl, sourceUrl } = usePublicLinks()
    const { bundle, build } = appBinary()
    const packages = usePackages()
    const version = packages.find(entry => entry.name === 'core')?.version ?? 'unknown'
    const features = packages.filter(entry => entry.name !== 'core')
    return (
        <ScrollView contentContainerClassName="p-4">
            <View className="w-full max-w-[640px] gap-6 self-center">
                <Box>
                    <Row testID="about-server" label="Server" value={address ?? 'Not connected'} />
                    <Row testID="about-version" label="Version" value={version} />
                    <OptionalRow testID="about-bundle" label="Bundle" value={bundle} />
                    <OptionalRow testID="about-build" label="App build" value={build} />
                    <ExternalLink label="Privacy policy" url={privacyUrl} />
                    <ExternalLink label="Source code (AGPL-3.0)" url={sourceUrl} />
                </Box>
                <IncludedPackages features={features} />
            </View>
        </ScrollView>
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

/** A row for a value that only some platforms have. */
function OptionalRow({ value, ...row }: { testID: string; label: string; value: string | null }) {
    if (value === null) return null
    return <Row {...row} value={value} />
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
            <Text className="text-sm text-link">{label}</Text>
        </Pressable>
    )
}
