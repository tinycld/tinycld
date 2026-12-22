import { AddressForm } from '@tinycld/core/components/connect/AddressForm'
import { BrandMark } from '@tinycld/core/components/connect/BrandMark'
import { ConnectIllustration } from '@tinycld/core/components/connect/ConnectIllustration'
import { PreAuthScreen } from '@tinycld/core/components/connect/PreAuthScreen'
import { SavedServerList } from '@tinycld/core/components/connect/SavedServerList'
import { DocumentTitle } from '@tinycld/core/components/DocumentTitle'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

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

function Headline({ copy }: { copy: ConnectCopy }) {
    return (
        <>
            <View className="mb-2 flex-row items-center gap-2">
                <View className="h-px w-[18px] bg-primary" />
                <Text className="text-[11px] font-semibold tracking-[2px] text-primary">
                    {copy.eyebrow}
                </Text>
            </View>
            <Text
                className="text-[32px] font-semibold leading-[36px] text-foreground"
                style={{ fontFamily: 'Georgia' }}
            >
                {copy.headline}{' '}
                <Text className="font-normal text-primary italic">{copy.headlineAccent}</Text>
            </Text>
            <Text className="mt-3.5 text-[15px] leading-[22px] text-foreground opacity-80">
                {copy.body}
            </Text>
        </>
    )
}
