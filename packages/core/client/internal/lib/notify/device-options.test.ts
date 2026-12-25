import { deviceOptionsOf } from '@tinycld/core/client/internal/lib/notify/device-options'
import { expect, test } from 'vitest'

// The server refuses `sandbox` for Android
test.each([
    ['android', true, 'android', 'production'],
    ['android', false, 'android', 'production'],
    ['ios', true, 'ios', 'sandbox'],
    ['ios', false, 'ios', 'production'],
])('%s, development %s', (os, isDevelopment, platform, environment) => {
    expect(deviceOptionsOf(os, isDevelopment)).toEqual({ platform, environment })
})
