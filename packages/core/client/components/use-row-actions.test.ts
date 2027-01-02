// @vitest-environment happy-dom
import { useRowActions } from '@tinycld/core/client/components/use-row-actions'
import { Platform } from 'react-native'
import { afterEach, expect, test, vi } from 'vitest'
import { setOS } from '../../../../tests/native-os'

const webOS = Platform.OS

afterEach(() => {
    Platform.OS = webOS
})

for (const os of ['ios', 'android'] as const) {
    test(`gives a screen reader the actions of the row, and runs the chosen one (${os})`, () => {
        setOS(os)
        const star = vi.fn()
        const remove = vi.fn()
        const props = useRowActions([
            { name: 'star', label: 'Star Plan', onPress: star },
            // As an action of `SwipeableRow`, which has no name
            { label: 'Delete', onPress: remove },
        ])
        expect(props.accessibilityActions).toEqual([
            { name: 'star', label: 'Star Plan' },
            { name: 'Delete', label: 'Delete' },
        ])
        props.onAccessibilityAction?.({ nativeEvent: { actionName: 'Delete' } })
        expect(remove).toHaveBeenCalledOnce()
        // The press of the row itself
        props.onAccessibilityAction?.({ nativeEvent: { actionName: 'activate' } })
        expect(star).not.toHaveBeenCalled()
        expect(remove).toHaveBeenCalledOnce()
    })
}

// The buttons of the row are there on the web: a second way would be a second control
test('gives nothing on the web', () => {
    setOS('web')
    expect(useRowActions([{ label: 'Delete', onPress: vi.fn() }])).toEqual({})
})
