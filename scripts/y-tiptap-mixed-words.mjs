// Shows a fault of @tiptap/y-tiptap: two people type at the same place before existing text, one of them is offline, and
// their words mix after the merge. `updateYText` finds an edit by comparing the texts (`simpleDiff`) and does not know the
// caret. When a typed letter equals the next letter of the text, it records a later place.
//   node scripts/y-tiptap-mixed-words.mjs
// It exits with 1 while the library has the fault. Thus it is no step of `check` or of CI.
import { Schema } from '@tiptap/pm/model'
import { updateYFragment, yXmlFragmentToProseMirrorRootNode } from '@tiptap/y-tiptap'
import * as Y from 'yjs'

const BASES = ['the end.', 'that is all.', 'and so on.', 'some text.', 'we are here.']
const WORDS = 'the |to |that |then |this is |a |and |big |their |two |so |some |we |was '.split('|')

const schema = new Schema({
    nodes: {
        doc: { content: 'paragraph' },
        paragraph: { content: 'text*' },
        text: {},
    },
})

const fragmentOf = doc => doc.getXmlFragment('prosemirror')
const read = doc => yXmlFragmentToProseMirrorRootNode(fragmentOf(doc), schema).textContent

function write(doc, text) {
    const node = schema.node('doc', null, schema.node('paragraph', null, schema.text(text)))
    const meta = { mapping: new Map(), isOMark: new Map() }
    doc.transact(() => updateYFragment(doc, fragmentOf(doc), node, meta))
}

function newDoc(clientID, start) {
    const doc = new Y.Doc()
    doc.clientID = clientID
    if (start) Y.applyUpdate(doc, start)
    return doc
}

/** One key after the other, as a person types. */
function typeAt(doc, place, typed) {
    for (const [index, letter] of [...typed].entries()) {
        const text = read(doc)
        write(doc, text.slice(0, place + index) + letter + text.slice(place + index))
    }
}

/** Both type at `place` with no connection, and then get the edits of the other. */
function merge(base, place, one, two, firstId) {
    const server = newDoc(100)
    write(server, base)
    const start = Y.encodeStateAsUpdate(server)
    const [a, b] = [newDoc(firstId, start), newDoc(3 - firstId, start)]
    typeAt(a, place, one)
    typeAt(b, place, two)
    const [ofA, ofB] = [Y.encodeStateAsUpdate(a), Y.encodeStateAsUpdate(b)]
    Y.applyUpdate(a, ofB)
    Y.applyUpdate(b, ofA)
    if (read(a) !== read(b)) throw new Error('the two documents are not the same')
    return read(a)
}

const letters = text => [...text].sort().join('')

function count(name, placeOf) {
    const mixed = []
    let total = 0
    let lost = 0
    for (const base of BASES) {
        const place = placeOf(base)
        const [head, tail] = [base.slice(0, place), base.slice(place)]
        for (const one of WORDS) {
            for (const two of WORDS) {
                for (const firstId of [1, 2]) {
                    total += 1
                    const text = merge(base, place, one, two, firstId)
                    if (letters(text) !== letters(base + one + two)) lost += 1
                    const isWhole = [one + two, two + one].some(
                        typed => text === head + typed + tail
                    )
                    if (!isWhole) mixed.push({ base, one, two, text })
                }
            }
        }
    }
    const example = mixed.find(({ one, two }) => one !== two)
    console.log(
        `${name}: ${mixed.length} of ${total} mixed, ${lost} with a lost letter`,
        example ?? ''
    )
    return mixed.length
}

const before = count('before the text', () => 0)
const behind = count('at the end of the text', base => base.length)
process.exitCode = before + behind > 0 ? 1 : 0
