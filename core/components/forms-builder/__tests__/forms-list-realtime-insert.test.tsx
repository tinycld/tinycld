// @vitest-environment happy-dom
// Repro for tinycld#544: a Delete on form A sent DELETE for form B, which
// another session created at the same time and which arrived over realtime.
import {
    act,
    cleanup,
    fireEvent,
    render as renderBare,
    screen,
    waitFor,
} from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { widgetHost } from '../../../lib/forms/__tests__/fixtures'
import { defaultDefinitionFor } from '../../../lib/forms/host'
import { OverlayProvider } from '../../../ui/overlay'
import { FormsList } from '../FormsList'

// The shared drax stub keys rows by id. The real useSortableList returns a
// stableKeyExtractor of `__drax_${index}` (react-native-drax 1.1.0,
// src/hooks/useSortableList.ts:28-30), so this file keys rows the same way.
vi.mock('react-native-drax', async importOriginal => {
    const stub = await importOriginal<typeof import('react-native-drax')>()
    return {
        ...stub,
        useSortableList: ({ data }: { data: unknown[] }) => ({
            data,
            stableKeyExtractor: (_item: unknown, index: number) => `__drax_${index}`,
        }),
    }
})

const wrap = (ui: ReactElement) => <OverlayProvider>{ui}</OverlayProvider>

afterEach(cleanup)

const form = (id: string, name: string, order: number, is_default = false) => ({
    id,
    host: 'gizmos:widget',
    name,
    slug: name.toLowerCase(),
    is_default,
    archived: false,
    order,
    definition: defaultDefinitionFor(widgetHost),
})
const base = form('fdefault', 'Default', 0, true)
const formA = form('fA', 'Form A', 1)
// Created by the other session with the same order, so it sorts above A.
const formB = form('fB', 'Form B', 1)

const mutation = () => ({ mutateAsync: vi.fn(async (..._args: unknown[]) => {}), isPending: false })
const admin = {
    host: {
        ...widgetHost,
        pkgSlug: 'gizmos',
        pkgName: 'Gizmos',
        ui: async () => ({ components: {} }),
    },
    forms: [base, formA],
    defaultForm: base,
    isReady: true,
    create: mutation(),
    duplicate: mutation(),
    rename: mutation(),
    setDefault: mutation(),
    archive: mutation(),
    reorder: mutation(),
    saveDefinition: mutation(),
    remove: mutation(),
}
vi.mock('../../../lib/forms/use-form-admin', () => ({ useFormAdmin: () => admin }))
vi.mock('../../../lib/forms/use-form-hosts', () => ({
    useFormHosts: () => [],
    useFormHost: () => undefined,
}))

const byId = (id: string) =>
    document.querySelector(`[testID="${id}"], [data-testid="${id}"]`) as HTMLElement | null

/**
 * Opens A's menu and holds A's menu item, as Playwright does when it resolves
 * `forms-delete-fA`. Then form B arrives above A, and the held item is clicked.
 */
function openMenuThenInsert(itemPrefix: string) {
    admin.forms = [base, formA]
    const view = renderBare(wrap(<FormsList hostKey="gizmos:widget" onOpen={() => {}} />))
    fireEvent.click(byId('forms-menu-fA') as HTMLElement)
    const held = byId(`${itemPrefix}-fA`) as HTMLElement
    expect(held).toBeTruthy()
    admin.forms = [base, formB, formA]
    view.rerender(wrap(<FormsList hostKey="gizmos:widget" onOpen={() => {}} />))
    return held
}

describe('FormsList when a form arrives above an open row menu', () => {
    it('keeps the open menu on form A', () => {
        openMenuThenInsert('forms-delete')
        expect(byId('forms-delete-fA')).toBeTruthy()
        expect(byId('forms-delete-fB')).toBeNull()
    })

    it('Delete confirms and removes form A, not B', async () => {
        const held = openMenuThenInsert('forms-delete')
        fireEvent.click(held)
        await act(async () => {
            fireEvent.click(findButton('Delete'))
        })
        await waitFor(() => expect(admin.remove.mutateAsync).toHaveBeenCalled())
        expect(admin.remove.mutateAsync).toHaveBeenCalledWith('fA')
    })

    it('Make default targets form A, not B', async () => {
        const held = openMenuThenInsert('forms-default')
        fireEvent.click(held)
        await waitFor(() => expect(admin.setDefault.mutateAsync).toHaveBeenCalled())
        expect(admin.setDefault.mutateAsync).toHaveBeenCalledWith('fA')
    })

    it('Archive targets form A, not B', async () => {
        const held = openMenuThenInsert('forms-archive')
        fireEvent.click(held)
        await waitFor(() => expect(admin.archive.mutateAsync).toHaveBeenCalled())
        expect(admin.archive.mutateAsync).toHaveBeenCalledWith({ id: 'fA', archived: true })
    })

    it('Rename renames form A, not B', async () => {
        const held = openMenuThenInsert('forms-rename')
        fireEvent.click(held)
        const input = document.querySelector('rn-textinput') as HTMLElement
        await act(async () => {
            fireEvent.input(input, { target: { value: 'Renamed' } })
        })
        await act(async () => {
            fireEvent.click(findButton('Save'))
        })
        await waitFor(() => expect(admin.rename.mutateAsync).toHaveBeenCalled())
        expect(admin.rename.mutateAsync).toHaveBeenCalledWith({ id: 'fA', name: 'Renamed' })
    })

    it('a confirm dialog opened before the insert still removes form A', async () => {
        admin.forms = [base, formA]
        const view = renderBare(wrap(<FormsList hostKey="gizmos:widget" onOpen={() => {}} />))
        fireEvent.click(byId('forms-menu-fA') as HTMLElement)
        fireEvent.click(byId('forms-delete-fA') as HTMLElement)
        admin.forms = [base, formB, formA]
        view.rerender(wrap(<FormsList hostKey="gizmos:widget" onOpen={() => {}} />))
        await act(async () => {
            fireEvent.click(findButton('Delete'))
        })
        await waitFor(() => expect(admin.remove.mutateAsync).toHaveBeenCalled())
        expect(admin.remove.mutateAsync).toHaveBeenLastCalledWith('fA')
    })
})

function findButton(label: string) {
    const last = screen.getAllByText(label).at(-1) as HTMLElement
    return (last.closest('[role="button"]') ?? last) as HTMLElement
}
