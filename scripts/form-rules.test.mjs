// The rules of TinyCld in `biome-plugins/` for forms and for secret inputs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { refusedLines } from './lint-rules.mjs'

function check(file, wrong, right) {
    const found = refusedLines({ [file]: [...wrong, ...right] })[file]
    assert.deepEqual(
        found.map(({ line }) => line),
        wrong
    )
}

const FILE = 'packages/widgets/client/a.tsx'

test('a Controller has no rules', () => {
    check(
        FILE,
        [
            'const a = <Controller control={c} name="a" rules={{ required: true }} render={r} />',
            'const b = <Controller rules={rules} name="b" render={r}></Controller>',
            "const c = useController({ control, name: 'c', rules: { required: true } })",
        ],
        [
            'const d = <Controller control={c} name="d" render={r} />',
            'const e = <RuleRows rules={rules} />',
            "const f = useController({ control, name: 'f' })",
            'const g = <Controller name="g" render={() => <RuleRows rules={rules} />} />',
        ]
    )
})

test('canSubmit is the state of the form and no check of the values', () => {
    check(
        FILE,
        [
            "const canSubmit = name.trim() !== ''",
            'const canSubmit = !!email && password.length > 11',
        ],
        ['const canSubmit = !isSubmitting && isValid', 'const canSend = !!email']
    )
})

test('a form schema does not coerce or preprocess', () => {
    const wrong = ['const a = z.coerce.number()', 'const b = z.preprocess(blankToNull, z.number())']
    const right = ['const c = z.number()', 'const d = z.string().transform(text => text.trim())']
    check(FILE, wrong, right)
    check('packages/widgets/shared/schemas.ts', wrong, right)
    check('packages/widgets/server/args.ts', [], wrong)
})

test('a secret input says what it holds', () => {
    check(
        FILE,
        [
            'const a = <TextInput secureTextEntry />',
            'const b = <RNTextInput secureTextEntry={isSecret}></RNTextInput>',
        ],
        [
            'const c = <TextInput secureTextEntry textContentType="none" />',
            'const d = <TextInput secureTextEntry={hide} textContentType={type} />',
            'const e = <TextInput />',
        ]
    )
})

// A file is in an exempt list only while it needs it, so a list can only get shorter
test('each file of an exempt list still has what its rule refuses', () => {
    const exempt = 'packages/core/shared/lib/forms/values.ts'
    const copy = 'packages/widgets/shared/values.ts'
    const lines = readFileSync(new URL(`../${exempt}`, import.meta.url), 'utf8').split('\n')
    assert.ok(refusedLines({ [copy]: lines })[copy].length > 0)
    check(exempt, [], ['const a = z.preprocess(blankToNull, z.number())'])
})
