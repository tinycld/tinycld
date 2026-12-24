import { Text } from 'react-native'

/** A spec writes `part` to `stepstub` before the app loads, and the part then throws. */
export default function TeamPart() {
    const { localStorage } = globalThis
    if (localStorage?.getItem('stepstub') === 'part') {
        // A part that is not there looks the same as one that threw
        localStorage.setItem('stepstub.threw', 'part')
        throw new Error('stepstub: the part of the Team step throws')
    }
    return (
        <Text testID="stepstub-team-part" className="mb-4 text-sm text-foreground">
            Import the team of the stub
        </Text>
    )
}
