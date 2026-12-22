// tsc takes the `.web` files of a library first, and the one of react-native-svg does not export the types of the
// props. Without them, an icon of lucide-react-native accepts no `color`.
import type { SvgProps as Props } from 'react-native-svg/lib/typescript/elements/Svg'

declare module 'react-native-svg' {
    export interface SvgProps extends Props {}
}
