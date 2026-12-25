import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { AddressForm } from '@tinycld/core/client/internal/components/connect/AddressForm'
import { BrandMark } from '@tinycld/core/client/internal/components/connect/BrandMark'
import { ConnectIllustration } from '@tinycld/core/client/internal/components/connect/ConnectIllustration'
import { PreAuthScreen } from '@tinycld/core/client/internal/components/connect/PreAuthScreen'
import { SavedServerList } from '@tinycld/core/client/internal/components/connect/SavedServerList'
import { leavePublicPage } from '@tinycld/core/client/internal/lib/leave-public-page'
import { useServerAddress } from '@tinycld/core/client/internal/lib/use-server-address'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ChevronLeft } from 'lucide-react-native'
import { router } from 'one'
import type { ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'

export interface ConnectCopy {
    eyebrow: string
    headline: string
    headlineAccent: string
    body: string
}

interface ConnectScreenProps {
    copy: ConnectCopy
    brandName: string
    /** Below the text, above the form for an address. */
    children?: ReactNode
}

/** The page for the servers: the ones on this device, and a form for a new one. */
export function ConnectScreen({ copy, brandName, children }: ConnectScreenProps) {
    return (
        <PreAuthScreen>
            <DocumentTitle title="Connect" includeOrg={false} />
            <View className="w-full max-w-[480px] flex-1 self-center web:justify-center">
                <BackButton />
                <BrandMark name={brandName} />
                <View className="my-6">
                    <ConnectIllustration height={130} />
                </View>
                <Headline copy={copy} />
                <View className="mt-6 gap-5">
                    {children}
                    <SavedServerList />
                    <AddressForm brandName={brandName} />
                </View>
            </View>
        </PreAuthScreen>
    )
}

const goBack = () => (router.canGoBack() ? leavePublicPage() : openPage('/', { action: 'replace' }))

/** The app has no header and iOS no back gesture, so the page has its own way back. With no server there is none. */
function BackButton() {
    const color = useThemeColor('muted-foreground')
    const address = useServerAddress()
    if (address === null) return null
    return (
        <Pressable
            testID="connect-back"
            accessibilityRole="button"
            onPress={goBack}
            hitSlop={8}
            className="mb-4 flex-row items-center gap-1 self-start py-2"
        >
            <ChevronLeft size={18} color={color} />
            <Text className="text-sm text-muted-foreground">Back</Text>
        </Pressable>
    )
}

function Headline({ copy }: { copy: ConnectCopy }) {
    return (
        <>
            <View className="mb-2 flex-row items-center gap-2">
                <View className="h-px w-[18px] bg-primary" />
                <Text className="text-[11px] font-semibold tracking-[2px] text-link">
                    {copy.eyebrow}
                </Text>
            </View>
            <PageHeading
                className="text-[32px] font-semibold leading-[36px] text-foreground"
                style={{ fontFamily: 'Georgia' }}
            >
                {copy.headline}{' '}
                <Text className="font-normal text-link italic">{copy.headlineAccent}</Text>
            </PageHeading>
            <Text className="mt-3.5 text-[15px] leading-[22px] text-foreground opacity-80">
                {copy.body}
            </Text>
        </>
    )
}
