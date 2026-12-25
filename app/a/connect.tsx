import { ConnectScreen } from '@tinycld/core/client/internal/components/connect/ConnectScreen'
import { FormMessage } from '@tinycld/core/client/internal/components/connect/FormMessage'
import { SubmitButton } from '@tinycld/core/client/internal/components/connect/SubmitButton'
import { WithSession } from '@tinycld/core/client/internal/components/WithSession'
import { openCurrentServer } from '@tinycld/core/client/internal/lib/open-current-server'
import { connectToServer } from '@tinycld/core/client/internal/lib/server-handoff'
import { hostOf } from '@tinycld/core/client/internal/lib/server-origin'
import { getCoreConfigOptional } from '@tinycld/core/client/lib/core-config'
import { errorToString, logDefect } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useServersStore } from '@tinycld/core/client/lib/servers'
import { View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

const DEMO_SERVER = 'https://demo.tinycld.org'

const copyOf = (isFirstServer: boolean, brandName: string) =>
    isFirstServer
        ? {
              eyebrow: 'WELCOME',
              headline: 'Pick a place to keep',
              headlineAccent: 'your stuff.',
              body: `${brandName} stores everything on a server you choose — no shared cloud, no telemetry, nothing in our hands.`,
          }
        : {
              eyebrow: 'SERVERS',
              headline: 'Choose or connect a',
              headlineAccent: 'server.',
              body: `${brandName} keeps each server separate. You stay signed in to each one, and you can switch between them any time.`,
          }

/** The native app has no server of its own, so the user chooses one first. */
export default function Connect() {
    const config = getCoreConfigOptional()
    const brandName = config?.brandName ?? 'TinyCld'
    const isFirstServer = useServersStore(state => state.servers.length === 0)
    return (
        <WithSession>
            <ConnectScreen copy={copyOf(isFirstServer, brandName)} brandName={brandName}>
                <DefaultServer
                    isVisible={isFirstServer}
                    address={config?.defaultServer ?? DEMO_SERVER}
                />
            </ConnectScreen>
        </WithSession>
    )
}

function DefaultServer({ isVisible, address }: { isVisible: boolean; address: string }) {
    const connect = useMutation({
        mutationFn: () => connectToServer(address),
        onSuccess: openCurrentServer,
        // The message is above the button
        onError: error => logDefect('connect.default-server', error),
    })
    if (!isVisible) return null
    return (
        <View>
            <FormMessage text={connect.error ? errorToString(connect.error) : null} />
            <SubmitButton
                testID="connect-use-default"
                label={`Use ${hostOf(address)}`}
                isBusy={connect.isPending}
                onPress={() => connect.mutate()}
            />
        </View>
    )
}
