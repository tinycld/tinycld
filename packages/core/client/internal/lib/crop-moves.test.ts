import { panned, zoomedTo } from '@tinycld/core/client/internal/lib/crop-moves'
import { expect, test } from 'vitest'

const SIZE = 200
const center = { x: 0.5, y: 0.5, zoom: 2 }

// An e2e run has one pointer, so it cannot pinch and drag at the same time
test('a pinch and a drag at the same time add up', () => {
    const steps = [1, 2, 3, 4]
    const crop = steps.reduce(
        current => zoomedTo(panned(current, -10, 0, SIZE), current.zoom * 1.1),
        center
    )
    expect(crop.zoom).toBeCloseTo(2 * 1.1 ** 4)
    expect(crop.x).toBeGreaterThan(0.6)
    expect(crop.y).toBe(0.5)
})

test('the picture follows the finger, and stops at its edge', () => {
    expect(panned(center, 50, -20, SIZE)).toEqual({ x: 0.25, y: 0.6, zoom: 2 })
    expect(panned(center, 500, -500, SIZE)).toEqual({ x: 0, y: 1, zoom: 2 })
})

test('at zoom 1 a drag changes nothing that a later zoom would show', () => {
    const whole = { x: 0.5, y: 0.5, zoom: 1 }
    expect(panned(whole, 80, 80, SIZE)).toEqual(whole)
})

test('the zoom stays between 1 and 8', () => {
    expect(zoomedTo(center, 0.2).zoom).toBe(1)
    expect(zoomedTo(center, 20).zoom).toBe(8)
})
