import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const RULE = join(APP_DIR, 'biome-plugins/choice-by-hand.grit')

const WRONG = [
    '<Pressable role="radio" aria-checked />',
    '<Pressable accessibilityRole="checkbox" aria-checked={isOn} onPress={press} />',
    "<Pressable {...choiceA11y('radio', isOn)} onPress={press}>{label}</Pressable>",
    "<Pressable {...choiceA11y(isMultiple ? 'checkbox' : 'radio', isOn)} />",
    "<Pressable role={isMultiple ? 'checkbox' : 'radio'} />",
    "<Pressable role={isOne && 'radio'} />",
    "<Pressable role={'radio'} />",
    '<AnimatedPressable role="switch" />',
    '<Animated.Pressable role="switch" />',
    '<TouchableOpacity role="switch" />',
    '<Button accessibilityRole="switch" onPress={press} />',
    // Its own keys are not all the keys of the pattern
    '<Pressable role="radio" onPress={press} onKeyDown={onKeyDown} />',
    '<Pressable\n    testID="x"\n    role="radio"\n    onPress={press}\n/>',
]
const RIGHT = [
    '<PressableChoice kind="checkbox" isChecked={isOn} onPress={press} />',
    '<ChoiceGroup label="Theme" arrowKeys="choose" options={options} />',
    '<View accessibilityRole="radiogroup" />',
    '<Pressable accessibilityRole="button" onPress={press} />',
    '<Pressable role="menuitemcheckbox" aria-checked onPress={press} />',
    // It shows a state, and the user cannot press it
    '<View role="checkbox" aria-checked />',
    '<Pressable accessibilityRole="button" testID="radio" />',
    // The role is of another element than the press
    '<Button onPress={press} icon={<View role="checkbox" />} />',
    "<Button onPress={press} icon={<View {...choiceA11y('checkbox', isOn)} />} />",
    '<Card role="checkbox" footer={<Button onPress={press} />} />',
    // The text is a value to compare with, and not the role
    "<Pressable role={kind === 'switch' ? 'button' : 'link'} />",
    "<Pressable role={'switch' === kind ? 'button' : 'link'} />",
]

/** The first line of each element that the rule refuses. */
function refused(t, elements) {
    const dir = mkdtempSync(join(tmpdir(), 'tinycld-lint-rule-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const config = { root: true, plugins: [RULE], linter: { rules: { preset: 'none' } } }
    writeFileSync(join(dir, 'biome.json'), JSON.stringify(config))
    const source = elements.map((element, index) => `const v${index} = ${element}`).join('\n')
    writeFileSync(join(dir, 'elements.tsx'), `${source}\n`)
    const biome = join(APP_DIR, 'node_modules/.bin/biome')
    const args = ['lint', '--max-diagnostics=none', '--reporter=github', 'elements.tsx']
    const { stdout } = spawnSync(biome, args, { cwd: dir, encoding: 'utf8' })
    const lines = source.split('\n')
    return [...stdout.matchAll(/,line=(\d+),/g)].map(([, line]) =>
        lines[Number(line) - 1].replace(/^const v\d+ = /, '')
    )
}

test('refuses a pressable radio, checkbox or switch that is made by hand', t => {
    const firstLines = WRONG.map(element => element.split('\n')[0])
    assert.deepEqual(refused(t, WRONG), firstLines)
})

test('takes the parts of the kit, and each other element', t => {
    // The last element shows that the rule ran
    assert.deepEqual(refused(t, [...RIGHT, WRONG[0]]), [WRONG[0]])
})
