import { notifyOwner } from '@tinycld/core/server/internal/automation/notify-owner'
import type { PlannedStep } from '@tinycld/core/server/internal/automation/run-action'
import { expect, test, vi } from 'vitest'

// The delivery asks for the level of a package only when the request names it.
test('a notification names the package of its trigger, whose data its text has', async () => {
    const notifyUsers = vi.fn()
    const step = {
        runId: 'run',
        index: 0,
        owner: { id: 'ada', role: 'member' },
        // A collection of another package
        trigger: { ref: 'widgets:part-added', collection: 'gadgets/parts' },
        record: null,
        action: { uid: 'a', ref: 'core:notify', params: {} },
        fields: null,
        server: { notify: { notifyUsers } },
    } as unknown as PlannedStep

    const given = { params: { title: 'Hello' }, values: {} as never, signal: {} as AbortSignal }
    await notifyOwner.run(step, given)

    expect(notifyUsers).toHaveBeenCalledWith(
        ['ada'],
        { type: 'automation', title: 'Hello', dataPackage: 'widgets' },
        { key: 'automation:run:0' }
    )
})
