import { getIcon } from '@tinycld/core/client/internal/components/workspace/package-icon-map'
import { BarChart3, CircleHelp, KeyRound, Map as MapIcon } from 'lucide-react-native'
import { expect, it } from 'vitest'

it.each([
    ['bar-chart-3', BarChart3],
    ['key-round', KeyRound],
    ['map', MapIcon],
    ['no-such-icon', CircleHelp],
    ['constructor', CircleHelp],
    ['', CircleHelp],
])('the icon of the name "%s"', (name, icon) => {
    expect(getIcon(name)).toBe(icon)
})
