import { expect, test } from 'vitest'
import { fileIdOf, fileSrc } from './authed-image'

test('an image source holds only the id of the file', () => {
    expect(fileSrc('01JABC')).toBe('/api/files/01JABC')
    expect(fileIdOf('/api/files/01JABC')).toBe('01JABC')
    expect(fileIdOf('/api/files/01JABC?token=x')).toBeNull()
    expect(fileIdOf('/api/files/01JABC/thumb/200')).toBeNull()
    expect(fileIdOf('https://other.example/api/files/01JABC')).toBeNull()
    expect(fileIdOf('data:image/png;base64,AA')).toBeNull()
})

// Each of these is another route of the server, or no file at all
test.each([
    '',
    '/api/files/',
    '/api/files/..',
    '/api/files/01JABC#x',
    '/api/files/01JABC/',
    ' /api/files/01JABC',
])('is not the source of a file: %j', src => {
    expect(fileIdOf(src)).toBeNull()
})
