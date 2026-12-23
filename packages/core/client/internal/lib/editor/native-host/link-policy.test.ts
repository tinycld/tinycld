import { expect, test } from 'vitest'
import { navigationOf } from './link-policy'

test.each([
    ['about:blank', 'stay'],
    ['https://example.com/a?b#c', 'open'],
    ['http://example.com', 'open'],
    ['HTTPS://EXAMPLE.COM', 'open'],
    ['mailto:a@example.com', 'open'],
    ['tel:+123', 'open'],
    ['javascript:alert(1)', 'refuse'],
    ['data:text/html,x', 'refuse'],
    ['file:///etc/hosts', 'refuse'],
    ['intent://x#Intent;end', 'refuse'],
    ['otherapp://pay', 'refuse'],
    ['about:srcdoc', 'refuse'],
    ['/a', 'refuse'],
    ['', 'refuse'],
])('%s: %s', (url, navigation) => {
    expect(navigationOf(url)).toBe(navigation)
})
