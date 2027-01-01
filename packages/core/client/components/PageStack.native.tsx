import { useStackScreenOptions } from '@tinycld/core/client/internal/lib/use-stack-screen-options'
import { Stack } from 'one'

export function PageStack() {
    return <Stack screenOptions={useStackScreenOptions()} />
}
