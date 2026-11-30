import { ConnectIllustration } from '@tinycld/core/components/connect/ConnectIllustration'
import { DocumentTitle } from '@tinycld/core/components/DocumentTitle'
import { getCoreConfigOptional } from '@tinycld/core/lib/core-config'
import { useMutation } from '@tinycld/core/lib/mutations'
import { navigateToOrigin } from '@tinycld/core/lib/navigate-to-origin'
import {
    getResolvedAddress,
    normalizeAddress,
    probeServer,
    setResolvedAddress,
} from '@tinycld/core/lib/server-address'
import { switchUrlFor } from '@tinycld/core/lib/server-handoff'
import { addServer, setActiveServer } from '@tinycld/core/lib/servers'
import { useThemeColor } from '@tinycld/core/lib/use-app-theme'
import { TextInput, useForm, z, zodResolver } from '@tinycld/core/ui/form'
import { router, useLocalSearchParams } from 'expo-router'
import { ChevronDown, Globe, Server } from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'

const FALLBACK_DEFAULT_SERVER = 'https://demo.tinycld.org'

const urlSchema = z.object({
    url: z.string().trim().min(1, 'Enter a server address.'),
})

export default function ConnectWeb() {
    const { backTo, mode } = useLocalSearchParams<{ backTo?: string; mode?: string }>()
    // `?mode=add` reaches here from the Servers list. A browser cannot hold a
    // session on another origin, so adding a server saves its address and opens
    // it; the switch names this server so the new one lists the way back.
    const isAddMode = mode === 'add'
    const config = getCoreConfigOptional()
    const brandName = config?.brandName ?? 'TinyCld'
    const defaultServer = config?.defaultServer ?? FALLBACK_DEFAULT_SERVER
    const defaultServerLabel = hostLabel(defaultServer) ?? 'demo.tinycld.org'

    // In add mode the address field is the whole point, so it starts open.
    const [expanded, setExpanded] = useState(isAddMode)

    const fg = useThemeColor('foreground')
    const bg = useThemeColor('background')
    const muted = useThemeColor('muted-foreground')

    const { control, handleSubmit, setError, clearErrors, formState } = useForm({
        resolver: zodResolver(urlSchema),
        defaultValues: { url: '' },
        mode: 'onChange',
    })

    async function connectTo(addr: string) {
        // probeServer, not probe: an address that merely answers is not
        // necessarily a TinyCld server. A host that returns 200 for every path
        // would pass a liveness check, so admission asks for org-info's JSON
        // shape and reports an ordinary, accurate error when it does not come.
        await probeServer(addr)
        if (isAddMode) {
            const origin = await addServer(addr)
            navigateToOrigin(switchUrlFor(origin, getResolvedAddress()))
            return
        }
        // setActiveServer is the only sanctioned writer of the active pointer,
        // on every platform — one code path. Web resolves same-origin, so the
        // extra list entry is inert bookkeeping here.
        await setActiveServer(addr)
        setResolvedAddress(addr)
        const target = backTo?.startsWith('/') ? backTo : '/'
        router.replace(target)
    }

    function reportUnreachable(label: string, err: unknown) {
        const reason = err instanceof Error ? err.message : 'Connection failed'
        setError('root', { type: 'server', message: `Couldn't reach ${label}: ${reason}` })
    }

    // The default server is not a form submission, but its failure is shown
    // in the same place as the custom address's, so it shares the root error.
    const connectDefault = useMutation({
        mutationFn: () => connectTo(normalizeAddress(defaultServer)),
        onMutate: () => clearErrors('root'),
        onError: err => reportUnreachable(defaultServerLabel, err),
    })

    const onSubmitCustom = () =>
        void handleSubmit(async ({ url }) => {
            const addr = normalizeAddress(url)
            try {
                await connectTo(addr)
            } catch (err) {
                reportUnreachable(addr, err)
            }
        })()

    // A successful connect stays busy until the route change unmounts the screen.
    const busyDefault = connectDefault.isPending || connectDefault.isSuccess
    const busyCustom = formState.isSubmitting || formState.isSubmitSuccessful
    const busy = busyDefault || busyCustom
    const submitError = formState.errors.root?.message

    return (
        <ScrollView
            className="flex-1 bg-background"
            contentContainerStyle={{
                flexGrow: 1,
                alignItems: 'center',
                justifyContent: 'center',
                padding: 32,
            }}
        >
            <DocumentTitle title="Connect" includeOrg={false} />
            <View
                className="w-full rounded-[20px] bg-surface border border-border overflow-hidden flex-row flex-wrap"
                style={{ maxWidth: 880 }}
            >
                <View
                    className="flex-1 p-10 bg-surface-secondary border-r border-border relative"
                    style={{ minWidth: 320 }}
                >
                    <View className="absolute top-0 bottom-0 left-0 w-[3px] bg-primary" />

                    <BrandMark name={brandName} />

                    <View className="flex-row items-center gap-2 mt-7 mb-2.5">
                        <View className="w-[18px] h-px bg-primary" />
                        <Text
                            className="text-[11px] font-semibold text-primary"
                            style={{ letterSpacing: 2 }}
                        >
                            WELCOME
                        </Text>
                    </View>

                    <Text
                        className="text-foreground text-4xl font-semibold"
                        style={{
                            lineHeight: 40,
                            letterSpacing: -1,
                            fontFamily: 'Georgia',
                        }}
                    >
                        Pick where your{' '}
                        <Text
                            className="italic font-normal text-primary"
                            style={{ fontFamily: 'Georgia' }}
                        >
                            stuff
                        </Text>{' '}
                        lives.
                    </Text>

                    <Text
                        className="text-foreground text-[15px] mt-4"
                        style={{
                            lineHeight: 24,
                            opacity: 0.78,
                            maxWidth: 380,
                        }}
                    >
                        {brandName} is a personal cloud — mail, calendar, files, contacts — all kept
                        on a server you choose. Use ours, or run your own. Either way, your data
                        stays on the box you point to.
                    </Text>

                    <View className="flex-1" />

                    <View className="mt-8">
                        <ConnectIllustration height={130} />
                    </View>
                </View>

                <View className="flex-1 p-10 gap-4" style={{ minWidth: 320 }}>
                    <Pressable
                        testID="connect-use-default"
                        onPress={() => connectDefault.mutate()}
                        disabled={busy}
                        className={`border-[1.5px] border-foreground bg-foreground rounded-2xl p-[18px] flex-row items-start gap-3.5 ${busy ? 'opacity-60' : 'opacity-100'}`}
                    >
                        <View className="w-9 h-9 rounded-[10px] items-center justify-center bg-background/10">
                            <Globe size={18} color={bg} />
                        </View>
                        <View className="flex-1">
                            <Text
                                className="text-background text-[15px] font-semibold"
                                style={{ letterSpacing: -0.2 }}
                            >
                                {busyDefault ? 'Connecting…' : `Use ${defaultServerLabel}`}
                            </Text>
                            <Text className="text-background opacity-70 text-[13px] leading-[19px] mt-[3px]">
                                Hosted by us. Free to start — fully encrypted, fully yours, no setup
                                required.
                            </Text>
                        </View>
                    </Pressable>

                    <View className="flex-row items-center gap-3">
                        <View className="flex-1 h-px bg-border" />
                        <Text
                            className="text-[11px] text-muted-foreground font-semibold"
                            style={{ letterSpacing: 2 }}
                        >
                            OR
                        </Text>
                        <View className="flex-1 h-px bg-border" />
                    </View>

                    <View className="border-[1.5px] border-border rounded-2xl bg-surface overflow-hidden">
                        <Pressable
                            onPress={() => setExpanded(open => !open)}
                            disabled={busy}
                            className="p-[18px] flex-row items-start gap-3.5"
                        >
                            <View className="w-9 h-9 rounded-[10px] bg-surface-secondary items-center justify-center">
                                <Server size={18} color={fg} />
                            </View>
                            <View className="flex-1">
                                <Text
                                    className="text-foreground text-[15px] font-semibold"
                                    style={{ letterSpacing: -0.2 }}
                                >
                                    I run my own server
                                </Text>
                                <Text className="text-muted-foreground text-[13px] leading-[19px] mt-[3px]">
                                    Self-hosted, on your machine or somewhere you rent.
                                </Text>
                            </View>
                            <View
                                className="mt-2"
                                style={{
                                    transform: [{ rotate: expanded ? '180deg' : '0deg' }],
                                }}
                            >
                                <ChevronDown size={18} color={muted} />
                            </View>
                        </Pressable>

                        {expanded ? (
                            <View className="px-[18px] pb-[18px] border-t border-border pt-4 gap-3">
                                <TextInput
                                    control={control}
                                    name="url"
                                    label="Server address"
                                    placeholder="https://pb.example.com"
                                    autoCapitalize="none"
                                    autoCorrect={false}
                                    keyboardType="url"
                                    hint="We'll ping /api/health to make sure it's listening."
                                />

                                {submitError ? (
                                    <View className="rounded-lg p-3 bg-danger-soft">
                                        <Text className="text-xs text-danger">{submitError}</Text>
                                    </View>
                                ) : null}

                                <Pressable
                                    onPress={onSubmitCustom}
                                    disabled={busy}
                                    className={`self-start bg-foreground rounded-[11px] py-[11px] px-[18px] ${busy ? 'opacity-[0.55]' : 'opacity-100'}`}
                                >
                                    <Text className="text-background text-sm font-semibold">
                                        {busyCustom ? 'Connecting…' : 'Connect'}
                                    </Text>
                                </Pressable>
                            </View>
                        ) : null}
                    </View>

                    {submitError && !expanded ? (
                        <View className="rounded-lg p-3 bg-danger-soft">
                            <Text className="text-xs text-danger">{submitError}</Text>
                        </View>
                    ) : null}
                </View>
            </View>
        </ScrollView>
    )
}

function BrandMark({ name }: { name: string }) {
    const initial = name.charAt(0).toUpperCase()
    return (
        <View className="flex-row items-center gap-2.5">
            <View className="w-8 h-8 rounded-[9px] bg-foreground items-center justify-center relative">
                <Text
                    className="text-background text-base font-bold"
                    style={{ fontFamily: 'Georgia' }}
                >
                    {initial}
                </Text>
                <View className="absolute top-1 right-1 w-[5px] h-[5px] rounded-full bg-primary" />
            </View>
            <View>
                <Text
                    className="text-foreground text-[15px] font-semibold"
                    style={{ fontFamily: 'Georgia' }}
                >
                    {name}
                </Text>
                <Text
                    className="text-[9px] text-muted-foreground mt-px font-semibold"
                    style={{ letterSpacing: 1.6 }}
                >
                    YOUR DATA, AT HOME
                </Text>
            </View>
        </View>
    )
}

function hostLabel(url: string | undefined): string | null {
    if (!url) return null
    try {
        return new URL(url).host
    } catch {
        return null
    }
}
