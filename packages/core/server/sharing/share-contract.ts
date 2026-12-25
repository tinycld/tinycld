// For the tests of a package, not for its server code. Core cannot know which records are below the target of a link, so
// each package says it in its `findFile`. A lookup that forgets this rule has correct types, and a visitor of one link then
// reads each file of the package. This contract finds that.

/** The change, as the app does it, or a sentence that says why this package cannot have it. */
export type ShareChange = (() => Promise<unknown>) | string

export interface ShareChanges {
    /**
     * The record goes to a place that the link does not open. Move the record, do not change the link: with another target
     * in the link, the lookup of the package is not tested.
     */
    moveOut: ShareChange
    /**
     * The record goes into the trash, or is deleted. When a package has folders, run the contract a second time with a
     * `makeShare` whose `moveOut` and `trash` change the parent folder of the record, and not the record.
     */
    trash: ShareChange
    /** The record gets another file. */
    replaceFile: ShareChange
    /** A person closes the link. */
    close: ShareChange
    /** The link comes to its end. */
    end: ShareChange
    /** The row of the link is deleted. */
    remove: ShareChange
    /**
     * The owner of the link is disabled, or made a guest, as an admin does it. Do not change the link. Make the link with
     * an owner of its own, so that this change stops no other share. It takes no sentence: an admin can disable each user,
     * so each package can have this change.
     */
    suspendOwner: () => Promise<unknown>
}

export interface ShareUnderTest {
    /** A shared record with a file. For a link to a folder: a record in a subfolder of that folder, not directly in it. */
    record: string
    /**
     * Asks a route of the package for the address of the file of a record, with a session of this link. Null when the
     * route refuses it. Throw an error for each other answer, such as a 500 or a 429.
     */
    addressOf: (record: string) => Promise<string | null>
    /** The GET of an address, with no session. */
    open: (address: string) => Promise<Response>
    changes: ShareChanges
}

/** The statuses of a file that a link does not open: a 500 also gives no file, but it is a defect. */
const REFUSED = [401, 404, 410]

/**
 * Proves on the routes of a package that a link opens only its own files, and only while it is good. `makeShare` makes a
 * new record and a new link at each call. It rejects with all that is wrong.
 *
 * The contract believes `makeShare`: one that changes the wrong thing can pass. So a reviewer must read it.
 *
 *     test('a link opens only its own files', () => proveShareContract(makeShare))
 */
export async function proveShareContract(makeShare: () => Promise<ShareUnderTest>): Promise<void> {
    const faults: string[] = []
    const say = (fault: string | null) => {
        if (fault !== null) faults.push(fault)
    }
    const [first, second] = [await makeShare(), await makeShare()]
    // The controls: with no file at all, each refusal below would be there for another reason
    say(await openFault(first, 'a new link'))
    say(await openFault(second, 'a second link'))
    if ((await first.addressOf(second.record)) !== null) {
        faults.push('a record outside the link: the package signed an address for it')
    }
    for (const name of CHANGES) say(await changeFault(name, await makeShare()))
    if (faults.length > 0) throw new Error(`the share links of this package:\n${faults.join('\n')}`)
}

const TITLES: Record<keyof ShareChanges, string> = {
    moveOut: 'a record that was moved out',
    trash: 'a record in the trash',
    replaceFile: 'a replaced file',
    close: 'a closed link',
    end: 'an ended link',
    remove: 'a removed link',
    suspendOwner: 'a link whose owner is disabled or a guest',
}
const CHANGES = [
    'moveOut',
    'trash',
    'replaceFile',
    'close',
    'end',
    'remove',
    'suspendOwner',
] as const

async function openFault(share: ShareUnderTest, title: string): Promise<string | null> {
    const address = await share.addressOf(share.record)
    if (address === null) return `${title}: it gives no address for its own record`
    const status = await statusOf(share, address)
    return status === 200 ? null : `${title}: its own file has the status ${status}`
}

async function changeFault(
    name: keyof ShareChanges,
    share: ShareUnderTest
): Promise<string | null> {
    const [title, change] = [TITLES[name], share.changes[name]]
    if (typeof change === 'string') {
        // A caller with no types can pass a sentence here
        if (name === 'suspendOwner') return `${title}: a package cannot be without this change`
        return change.trim() ? null : `${title}: say why this package cannot have it`
    }
    const before = await share.addressOf(share.record)
    if (before === null) return `${title}: there was no address before the change`
    await change()
    const status = await statusOf(share, before)
    if (!REFUSED.includes(status)) return `${title}: the old address has the status ${status}`
    if (name === 'replaceFile') return openFault(share, `${title}, with a new address`)
    const after = await share.addressOf(share.record)
    return after === null ? null : `${title}: the package signed a new address for it`
}

async function statusOf(share: ShareUnderTest, address: string): Promise<number> {
    const response = await share.open(address)
    await response.body?.cancel()
    return response.status
}
