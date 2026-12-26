import type { ClientPackageEntry, PackageHelpTopic } from 'ferrobase:packages'
import {
    findTopic,
    searchTopics,
    visibleGroups,
} from '@tinycld/core/client/internal/lib/help/topics'
import { __resetCoreConfigForTests, configureCore } from '@tinycld/core/client/lib/core-config'
import { afterEach, describe, expect, it } from 'vitest'

function topic(
    id: `${string}:${string}`,
    { title = id, hiddenWhen = null }: { title?: string; hiddenWhen?: string | null } = {}
): PackageHelpTopic {
    return {
        id,
        topic: id.slice(id.indexOf(':') + 1),
        title,
        summary: '',
        tags: [],
        order: null,
        hiddenWhen,
        load: async () => ({ default: '', images: {} }),
    }
}

function entry(name: string, help: PackageHelpTopic[], label?: string): ClientPackageEntry {
    const nav = label === undefined ? null : { label, icon: 'box', order: 1 }
    return { name, version: '1.0.0', mount: null, publicMount: null, nav, settings: [], help }
}

const PACKAGES = [
    entry('alpha', []),
    entry('core', [topic('core:themes', { title: 'Themes' })]),
    entry(
        'shop',
        [
            topic('shop:orders', { title: 'Orders' }),
            topic('shop:cards', { title: 'Cards', hiddenWhen: 'pkg.shop.noCards' }),
        ],
        'My shop'
    ),
    entry('stock', [topic('stock:count', { title: 'Count', hiddenWhen: '!pkg.stock.counts' })]),
]
const HIDDEN = { 'pkg.shop.noCards': true, 'pkg.stock.counts': false }
const NONE: ReadonlySet<string> = new Set()

const idsOf = (topics: readonly { id: string }[]) => topics.map(({ id }) => id)

afterEach(__resetCoreConfigForTests)

describe('visibleGroups', () => {
    it('gives core first, then the packages by name, and no package without a topic', () => {
        const groups = visibleGroups(PACKAGES, {}, NONE)
        expect(groups.map(({ name }) => name)).toEqual(['core', 'shop', 'stock'])
    })

    it('labels a group with the label of the navigation, else with the name', () => {
        const labels = visibleGroups(PACKAGES, {}, NONE).map(({ label }) => label)
        expect(labels).toEqual(['TinyCld', 'My shop', 'stock'])
    })

    it('labels core with the name of the product', () => {
        configureCore({ brandName: 'Acme' })
        expect(visibleGroups(PACKAGES, {}, NONE)[0].label).toBe('Acme')
    })

    it('leaves out a hidden topic, and a group whose topics are all hidden', () => {
        const groups = visibleGroups(PACKAGES, HIDDEN, NONE)
        expect(groups.map(({ topics }) => idsOf(topics))).toEqual([
            ['core:themes'],
            ['shop:orders'],
        ])
    })

    it('shows a topic whose condition the server did not give', () => {
        expect(idsOf(visibleGroups(PACKAGES, {}, NONE)[1].topics)).toEqual([
            'shop:orders',
            'shop:cards',
        ])
    })

    it('leaves out a closed package', () => {
        const groups = visibleGroups(PACKAGES, {}, new Set(['shop']))
        expect(groups.map(({ name }) => name)).toEqual(['core', 'stock'])
    })
})

describe('findTopic', () => {
    it('finds a topic by its id', () => {
        const groups = visibleGroups(PACKAGES, HIDDEN, NONE)
        expect(findTopic(groups, 'shop:orders')?.title).toBe('Orders')
    })

    it('does not find a hidden topic, a topic of a closed package, or no id', () => {
        const groups = visibleGroups(PACKAGES, HIDDEN, new Set(['core']))
        expect(findTopic(groups, 'shop:cards')).toBeNull()
        expect(findTopic(groups, 'core:themes')).toBeNull()
        expect(findTopic(groups, null)).toBeNull()
    })
})

describe('searchTopics', () => {
    const bodies = new Map([
        ['shop:orders', 'Press the zebra ![A new invoice](images/lion.png)'],
        ['shop:cards', 'Press the zebra'],
        ['core:themes', 'Press the zebra'],
    ])

    it('gives each visible topic for an empty text', () => {
        const groups = visibleGroups(PACKAGES, HIDDEN, NONE)
        expect(idsOf(searchTopics(groups, ' ', bodies))).toEqual(['core:themes', 'shop:orders'])
    })

    it('finds no hidden topic and no topic of a closed package', () => {
        const groups = visibleGroups(PACKAGES, HIDDEN, new Set(['core']))
        expect(idsOf(searchTopics(groups, 'zebra', bodies))).toEqual(['shop:orders'])
    })

    it('finds the text of an image, and not its path', () => {
        const groups = visibleGroups(PACKAGES, {}, NONE)
        expect(idsOf(searchTopics(groups, 'invoice', bodies))).toEqual(['shop:orders'])
        expect(searchTopics(groups, 'lion', bodies)).toEqual([])
    })

    it('finds a title before the bodies are there', () => {
        const groups = visibleGroups(PACKAGES, {}, NONE)
        expect(idsOf(searchTopics(groups, 'orders', new Map()))).toEqual(['shop:orders'])
    })
})
