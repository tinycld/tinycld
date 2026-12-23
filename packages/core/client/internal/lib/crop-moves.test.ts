import {
    cropText,
    panned,
    withAspect,
    zoomedTo,
} from '@tinycld/core/client/internal/lib/crop-moves'
import { expect, test } from 'vitest'

const SIZE = 200
const center = { x: 0.5, y: 0.5, zoom: 2, aspect: 1 }
const wide = { x: 0.5, y: 0.5, zoom: 1, aspect: 3 }
const tall = { x: 0.5, y: 0.5, zoom: 1, aspect: 0.5 }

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
    expect(panned(center, 50, -20, SIZE)).toEqual({ ...center, x: 0.25, y: 0.6 })
    expect(panned(center, 500, -500, SIZE)).toEqual({ ...center, x: 0, y: 1 })
})

test('a side that fits the frame does not move, so a later zoom shows no change there', () => {
    const whole = { ...center, zoom: 1 }
    expect(panned(whole, 80, 80, SIZE)).toEqual(whole)
    expect(panned(wide, 50, 50, SIZE)).toEqual({ ...wide, x: 0.375 })
    expect(panned(tall, 50, 50, SIZE)).toEqual({ ...tall, y: 0.25 })
    // Less than one pixel of the long side is outside the frame
    const almostSquare = { ...whole, aspect: 1.001 }
    expect(panned(almostSquare, 80, 80, SIZE)).toEqual(almostSquare)
})

test('the picture follows the finger along its long side at each zoom', () => {
    // 3 times 400 pixels, less the frame: 1000 pixels of room
    expect(panned({ ...wide, zoom: 2 }, -100, -100, SIZE)).toEqual({
        ...wide,
        zoom: 2,
        x: 0.6,
        y: 1,
    })
})

test('the zoom stays between 1 and 8', () => {
    expect(zoomedTo(center, 0.2).zoom).toBe(1)
    expect(zoomedTo(center, 20).zoom).toBe(8)
})

test('the crop takes the aspect of the picture, and a size that is not known is a square', () => {
    expect(withAspect(center, { width: 400, height: 1600 })).toEqual({ ...center, aspect: 0.25 })
    expect(withAspect(tall, { width: 0, height: 0 }).aspect).toBe(1)
})

test('the text for a screen reader does not ask for a zoom when a drag already works', () => {
    expect(cropText({ ...center, zoom: 1 })).toContain('Zoom in to move it.')
    expect(cropText(wide)).toBe('Zoom 100%. The frame is 50% from the left and 50% from the top.')
})
