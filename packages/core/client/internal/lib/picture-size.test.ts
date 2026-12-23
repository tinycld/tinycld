import { fitWithinMaxEdge } from '@tinycld/core/client/internal/lib/picture-size'
import { expect, test } from 'vitest'

test.each([
    ['a small picture stays as it is', [400, 300], [400, 300]],
    ['a wide one', [4000, 2000], [1024, 512]],
    ['a tall one', [2000, 4000], [512, 1024]],
    ['a square one', [3000, 3000], [1024, 1024]],
    ['whole pixels', [3000, 1777], [1024, 607]],
    ['no edge of 0', [10_000, 1], [1024, 1]],
])('%s', (_name, [width, height], [fittedWidth, fittedHeight]) => {
    expect(fitWithinMaxEdge(width, height)).toEqual({ width: fittedWidth, height: fittedHeight })
})
