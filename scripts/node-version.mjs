// Stops a script on an old Node. Import this file first: imports run in order, so the message comes before the code
// that needs Node 26. This file itself uses only what an old Node knows.
const MIN_NODE = 26

export function nodeProblem(version) {
    if (Number(version.split('.')[0]) >= MIN_NODE) return undefined
    return `Node ${MIN_NODE} is necessary. Run \`nvm use ${MIN_NODE}\`.`
}

const problem = nodeProblem(process.versions.node)
if (problem) {
    console.error(problem)
    process.exit(1)
}
