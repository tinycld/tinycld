import { files, routes } from 'ferrobase:server'

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }
const escaped = (text: string) => text.replace(/[&<>]/g, character => ENTITIES[character])

// Makes a document of a text file, with a paragraph for each line. Each file of the specs is for each user, so it checks
// no access: a real package must.
routes.get('/render/:file', async (_request, { params }) => {
    const { body } = await files.get(params.file)
    const lines = (await new Response(body).text()).split('\n')
    const html = lines.map(line => `<p>${escaped(line)}</p>`).join('')
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
})
