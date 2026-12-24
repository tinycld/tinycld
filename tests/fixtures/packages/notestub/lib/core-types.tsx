// The types that core gives to a feature. `pnpm run check` compiles each fixture package: an `@ts-expect-error` line
// that has no error stops it, and so does a type of core that became `any`. No route imports this file.
import { EmptyState } from '@tinycld/core/client/components/EmptyState'
// The whole type comes from an internal file of core. With the key `null` for `internal/` in `exports`, it is `any`.
import type { FieldWidth } from '@tinycld/core/shared/lib/forms/definition'
import { View } from 'react-native'

export const right: FieldWidth = 'half'
// @ts-expect-error: no width has this name
export const wrong: FieldWidth = 'no width'

// `className` is a prop of `View`: core gives it to the types of a feature
export const Message = () => (
    <View className="p-2">
        {/* @ts-expect-error: a number is no message */}
        <EmptyState message={5} />
    </View>
)
