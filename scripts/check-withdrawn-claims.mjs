/**
 * check-withdrawn-claims.mjs
 *
 * Fails the build if a claim or citation this project has withdrawn is back on
 * the site. The list is scripts/withdrawn-claims.json, copied from the research
 * tree (Workflow/claims/). Reads src/, public/ and index.html, so en.json and
 * nl.json are covered. Matching is per line and ignores case.
 *
 * Runs in `pnpm build`, in deploy.yml, and standalone as `pnpm check:claims`.
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { claims } = JSON.parse(fs.readFileSync(path.join(root, 'scripts/withdrawn-claims.json'), 'utf8'))
if (!Array.isArray(claims) || claims.length === 0) {
  console.error('withdrawn-claims: the list is empty or unreadable')
  process.exit(1)
}
const rules = claims.map(c => ({ ...c, rx: new RegExp(c.pattern, 'i') }))
const TEXT = /\.(json|tsx?|jsx?|mjs|html|md|txt|csv)$/i

function walk(p, out = []) {
  if (!fs.existsSync(p)) return out
  if (fs.statSync(p).isFile()) return TEXT.test(p) ? [...out, p] : out
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    const q = path.join(p, e.name)
    if (e.isDirectory()) walk(q, out)
    else if (TEXT.test(e.name)) out.push(q)
  }
  return out
}

const files = ['src', 'public', 'index.html'].flatMap(d => walk(path.join(root, d)))
let bad = 0
for (const f of files) {
  fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    for (const r of rules) {
      if (r.rx.test(line)) {
        bad++
        console.error(`✗ ${r.id} ${path.relative(root, f)}:${i + 1}  ${r.why}`)
      }
    }
  })
}
if (bad) {
  console.error(`withdrawn-claims: ${bad} hit(s). Remove or correct before building.`)
  process.exit(1)
}
console.log(`✓ withdrawn-claims: ${files.length} files, ${rules.length} withdrawn claims, none present`)
