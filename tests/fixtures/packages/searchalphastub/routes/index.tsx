import { Text } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function Landing() {
    return (
        <Text testID="searchalphastub-landing" className="p-4 text-foreground">
            Search Alpha landing
        </Text>
    )
}
