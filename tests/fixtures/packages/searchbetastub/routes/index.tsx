import { Text } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function Landing() {
    return (
        <Text testID="searchbetastub-landing" className="p-4 text-foreground">
            Search Beta landing
        </Text>
    )
}
