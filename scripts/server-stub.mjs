// For a script that loads the server code of a package in Node: only the server has the module `ferrobase:server`.
import { readFileSync } from 'node:fs'
import ts from 'typescript'

/** Takes each call and gives a value for each use. `then` is absent, so an `await` of it ends. */
export const inert = new Proxy(() => {}, {
    get: (_, key) => {
        if (key === Symbol.toPrimitive) return () => ''
        return key === 'then' ? undefined : inert
    },
    apply: () => inert,
})

/** The names that a module imports from `specifier`: an ES module must have each one as an export. */
export function importedNames(file, specifier) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
    return source.statements
        .filter(ts.isImportDeclaration)
        .filter(({ moduleSpecifier }) => moduleSpecifier.text === specifier)
        .flatMap(({ importClause }) => importClause?.namedBindings?.elements ?? [])
        .map(element => (element.propertyName ?? element.name).text)
}
