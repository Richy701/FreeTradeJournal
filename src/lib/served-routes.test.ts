import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import vercel from '../../vercel.json'
import firmPages from '../data/firm-pages.json'

// An address Vercel doesn't recognise returns a real 404. Every page in the app
// must therefore be prerendered, rewritten to the app shell, or redirected.
const read = (file: string) => readFileSync(file, 'utf8')
const appRoutes = [...read('src/App.tsx').matchAll(/<Route\s+path="(\/[^"]*)"/g)].map((m) => m[1])
const prerendered = new Set([
  ...read('scripts/prerender.mjs').split('const ROUTES = [')[1].split('];')[0].matchAll(/^\s*"(\/[^"]*)"/gm),
].map((m) => m[1]).concat('/blog', firmPages.map((p) => `/${p.slug}`)))
const redirected = new Set(vercel.redirects.map((r) => r.source))
const shell = vercel.rewrites
  .filter((r) => r.destination === '/index.html')
  .map((r) => new RegExp(`^${r.source}$`))
const servesApp = (path: string) => shell.some((re) => re.test(path))

describe('addresses the site answers', () => {
  it('finds the app routes', () => expect(appRoutes.length).toBeGreaterThan(40))
  it.each(appRoutes.filter((p) => !p.includes(':')))('%s is served', (path) => {
    expect(prerendered.has(path) || redirected.has(path) || servesApp(path)).toBe(true)
  })
  it.each(['/dashboard/', '/settings/'])('%s works with a trailing slash', (path) => {
    expect(servesApp(path)).toBe(true)
  })
  it.each(['/nope', '/blog/nope', '/dashboarddownload', '/dashboard/nope', '/api/nope', '/404'])(
    '%s is left to return a 404', (path) => expect(servesApp(path)).toBe(false))
})
