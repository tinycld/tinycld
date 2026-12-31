import { qrPath } from '@tinycld/core/client/components/settings/security/qr-matrix'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { View } from 'react-native'
import Svg, { Path } from 'react-native-svg'

// Always dark modules on a light card, in both themes: many scanners cannot
// read an inverted (light on dark) code. The `qr-*` tokens thus have one value.
const QUIET_ZONE = 4

export function QrCode({
    value,
    size = 184,
    accessibilityLabel = 'QR code for your authenticator app',
}: {
    value: string
    size?: number
    accessibilityLabel?: string
}) {
    const ink = useThemeColor('qr-ink')
    const { path, size: modules } = qrPath(value)
    const box = modules + QUIET_ZONE * 2
    return (
        <View
            className="self-center rounded-lg bg-qr-paper p-1"
            accessibilityLabel={accessibilityLabel}
        >
            <Svg width={size} height={size} viewBox={`${-QUIET_ZONE} ${-QUIET_ZONE} ${box} ${box}`}>
                <Path d={path} fill={ink} />
            </Svg>
        </View>
    )
}
