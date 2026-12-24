/**
 * prerender.mjs
 *
 * Runs after `vite build` + `vite build --ssr`. For each route:
 *
 *   1. Renders the React app to HTML via StaticRouter (real content for crawlers)
 *   2. Injects per-page <title>, <meta>, <link> tags from PAGE_META registry
 *   3. Writes dist/<route>/index.html
 *
 * Head tag injection uses the PAGE_META registry directly (plain TS objects
 * compiled into the SSR bundle) — no dependency on react-helmet-async's SSR
 * path, which is broken under React 19.
 *
 * Also writes sitemap.xml and robots.txt.
 */

import fs   from 'fs'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

const __dirname   = path.dirname(fileURLToPath(import.meta.url))
const distDir     = path.resolve(__dirname, '../dist')
const serverEntry = path.join(distDir, 'server', 'entry-server.js')
const templatePath = path.join(distDir, 'index.html')

const ROUTES = [
  '/',
  '/mill',
  '/name',
  '/dna',
  '/research',
  '/research/victor',
  '/research/louis-friese',
  '/research/robrecht',
  '/research/loys-le-hase',
  '/research/jan-sans-terre',
  '/research/despars-compendium',
  '/research/victor-dossier',
  '/research/praet-dossier',
  '/research/praet-lineage-dossier',
  '/lineage',
  '/about',
  '/contact',
  '/research/bibliography',
  '/research/methodology',
  '/research/gap-dossier',
  '/docs',
  '/name/surname-origins',
  '/name/bearers',
  '/research/drincham-dossier',
  '/license',
]

// Withdrawn pages: old address → where visitors are sent. GitHub Pages has no
// server redirects, so each gets a small HTML page that forwards. Not in the sitemap.
const REDIRECTS = {
  '/research/nieus-seals': '/research/',
}

// ── Head tag builder ───────────────────────────────────────────────────────

function buildHeadTags(meta) {
  if (!meta) return ''

  const esc = (s) => (s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  const lines = []

  // Title — replace template default, don't append
  // (handled separately in injectIntoTemplate)

  // Description
  if (meta.description) {
    lines.push(`<meta name="description" content="${esc(meta.description)}" />`)
  }

  // Canonical
  if (meta.canonical) {
    lines.push(`<link rel="canonical" href="${esc(meta.canonical)}" />`)
  }

  // Open Graph
  if (meta.ogTitle) {
    lines.push(`<meta property="og:title" content="${esc(meta.ogTitle)}" />`)
  }
  if (meta.ogDescription) {
    lines.push(`<meta property="og:description" content="${esc(meta.ogDescription)}" />`)
  }
  if (meta.canonical) {
    lines.push(`<meta property="og:url" content="${esc(meta.canonical)}" />`)
  }
  if (meta.ogType) {
    lines.push(`<meta property="og:type" content="${esc(meta.ogType)}" />`)
  }
  if (meta.ogImage) {
    lines.push(`<meta property="og:image" content="${esc(meta.ogImage)}" />`)
  }

  return lines.join('\n    ')
}

// ── Template injection ─────────────────────────────────────────────────────

function injectIntoTemplate(template, appHtml, meta) {
  let html = template

  // react-helmet-async v3 disables itself under React 19 and renders its <title>/<meta>/
  // <link> tags inline in the app markup instead of collecting them for the <head>. The
  // correct head tags are injected from PAGE_META below, so strip the stray in-body copies:
  // left in #root they duplicate the metadata and cause a hydration mismatch (React #418),
  // because the client — where Helmet works — relocates them to <head>. No legitimate
  // <title>/<meta>/<link> is ever rendered in the app body, so a global strip is safe.
  const cleanApp = appHtml.replace(
    /<title\b[^>]*>[\s\S]*?<\/title>|<meta\b[^>]*\/?>|<link\b[^>]*\/?>/gi,
    ''
  )

  // 1. Replace app shell with rendered content
  html = html.replace('<div id="root"></div>', `<div id="root">${cleanApp}</div>`)

  if (!meta) return html

  const esc = (s) => (s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;')

  // 2. Replace default title
  html = html.replace(
    /<title>[^<]*<\/title>/,
    `<title>${esc(meta.title)}</title>`
  )

  // 3. Strip template-level defaults that get per-page replacements
  //    (canonical, description, og:title, og:description, og:url, og:type)
  html = html
    .replace(/\n\s*<link rel="canonical"[^>]*>/g, '')
    .replace(/\n\s*<meta name="description"[^>]*>/g, '')
    .replace(/\n\s*<meta property="og:title"[^>]*>/g, '')
    .replace(/\n\s*<meta property="og:description"[^>]*>/g, '')
    .replace(/\n\s*<meta property="og:url"[^>]*>/g, '')
    .replace(/\n\s*<meta property="og:type"[^>]*>/g, '')

  // 4. Inject per-page tags before </head>
  const perPageTags = buildHeadTags(meta)
  if (perPageTags) {
    html = html.replace(
      '  </head>',
      `    <!-- Per-page meta -->\n    ${perPageTags}\n  </head>`
    )
  }

  return html
}

// ── Main ───────────────────────────────────────────────────────────────────

async function prerender() {
  console.log('🏗  Starting prerender...\n')

  if (!fs.existsSync(serverEntry)) {
    console.error('❌  SSR bundle not found:', serverEntry)
    process.exit(1)
  }

  const { render, PAGE_META } = await import(pathToFileURL(serverEntry).href)

  if (!PAGE_META) {
    console.error('❌  PAGE_META not exported from entry-server. Check src/entry-server.tsx.')
    process.exit(1)
  }

  // Read the Vite-built template and ensure #root is empty before use.
  // If a previous prerender run wrote homepage content into dist/index.html,
  // injectIntoTemplate would fail to find '<div id="root"></div>' and silently
  // return the homepage HTML for every route. Stripping it here is the fix.
  const rawTemplate = fs.readFileSync(templatePath, 'utf-8')
  const template = rawTemplate.replace(
    /<div id="root">[\s\S]*?<\/div>/,
    '<div id="root"></div>'
  )
  let ok = 0

  for (const route of ROUTES) {
    try {
      let pageHtml

      if (route === '/docs') {
        pageHtml = template
      } else {
        const { html: appHtml } = render(route)
        const meta = PAGE_META[route]
        pageHtml = injectIntoTemplate(template, appHtml, meta)
      }

      const outDir  = route === '/' ? distDir : path.join(distDir, route.slice(1))
      fs.mkdirSync(outDir, { recursive: true })
      const outPath = path.join(outDir, 'index.html')
      fs.writeFileSync(outPath, pageHtml)

      console.log(`  ✓  ${route.padEnd(38)} →  ${path.relative(distDir, outPath)}`)
      ok++
    } catch (err) {
      console.error(`  ✗  ${route.padEnd(38)} →  ERROR: ${err.message}`)
      if (process.env.DEBUG) console.error(err.stack)
    }
  }

  console.log(`\n✅  Prerendered ${ok}/${ROUTES.length} routes.`)
  copyBibliographyJson()
  writeRedirects()
  writeSitemap(PAGE_META)
  writeRobots()
}

// ── Redirects for withdrawn pages ──────────────────────────────────────────

function writeRedirects() {
  for (const [from, to] of Object.entries(REDIRECTS)) {
    const outDir = path.join(distDir, from.slice(1))
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(path.join(outDir, 'index.html'), `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Page withdrawn | vanvlaenderen.org</title>
    <meta name="robots" content="noindex" />
    <link rel="canonical" href="https://vanvlaenderen.org${to}" />
    <meta http-equiv="refresh" content="0; url=${to}" />
  </head>
  <body><p>This article has been withdrawn. <a href="${to}">Go to the research overview</a>.</p></body>
</html>
`)
    console.log(`  ↪  ${from} → ${to}`)
  }
}

// ── Machine-readable bibliography endpoint ─────────────────────────────────
// The canonical bibliography lives in src/data/bibliography.json so the
// BibliographyPage can import it statically (fully prerendered entries).
// Copy it into dist/data/ so /data/bibliography.json stays available as a
// machine-readable endpoint for external consumers.

function copyBibliographyJson() {
  const src = path.resolve(__dirname, '../src/data/bibliography.json')
  const outDir = path.join(distDir, 'data')
  fs.mkdirSync(outDir, { recursive: true })
  fs.copyFileSync(src, path.join(outDir, 'bibliography.json'))
  console.log('\n📚  data/bibliography.json copied to dist')
}

// ── Sitemap ────────────────────────────────────────────────────────────────

function writeSitemap(PAGE_META) {
  const today = new Date().toISOString().slice(0, 10)

  const routeMeta = {
    '/':                               { priority: '1.0', changefreq: 'monthly' },
    '/mill':                           { priority: '0.8', changefreq: 'monthly' },
    '/name':                           { priority: '0.8', changefreq: 'monthly' },
    '/dna':                            { priority: '0.8', changefreq: 'monthly' },
    '/research':                       { priority: '0.9', changefreq: 'weekly'  },
    '/research/victor':                { priority: '0.9', changefreq: 'weekly'  },
    '/research/louis-friese':          { priority: '0.8', changefreq: 'monthly' },
    '/research/robrecht':              { priority: '0.9', changefreq: 'weekly'  },
    '/research/loys-le-hase':          { priority: '0.9', changefreq: 'weekly'  },
    '/research/jan-sans-terre':        { priority: '0.9', changefreq: 'weekly'  },
    '/research/despars-compendium':    { priority: '0.7', changefreq: 'monthly' },
    '/research/victor-dossier':        { priority: '0.9', changefreq: 'weekly'  },
    '/research/praet-dossier':         { priority: '0.8', changefreq: 'monthly' },
    '/research/praet-lineage-dossier': { priority: '0.7', changefreq: 'monthly' },
    '/research/gap-dossier':           { priority: '0.8', changefreq: 'monthly' },
    '/lineage':                        { priority: '0.8', changefreq: 'monthly' },
    '/about':                          { priority: '0.6', changefreq: 'yearly'  },
    '/contact':                        { priority: '0.5', changefreq: 'yearly'  },
    '/research/bibliography':          { priority: '0.9', changefreq: 'weekly'  },
    '/research/methodology':           { priority: '0.8', changefreq: 'monthly' },
    '/name/surname-origins':           { priority: '0.9', changefreq: 'monthly' },
    '/name/bearers':                   { priority: '0.8', changefreq: 'monthly' },
    '/research/drincham-dossier':      { priority: '0.9', changefreq: 'monthly' },
    '/license':                        { priority: '0.3', changefreq: 'yearly'  },
  }

  const urls = ROUTES.filter(route => route !== '/docs').map(route => {
    const sm  = routeMeta[route] ?? { priority: '0.7', changefreq: 'monthly' }
    const loc = PAGE_META[route]?.canonical
              ?? `https://vanvlaenderen.org${route === '/' ? '' : route + '/'}`
    return `  <url>
    <loc>${loc}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${sm.changefreq}</changefreq>
    <priority>${sm.priority}</priority>
  </url>`
  }).join('\n')

  fs.writeFileSync(
    path.join(distDir, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`
  )
  console.log('\n📍  sitemap.xml written')
}

// ── robots.txt ─────────────────────────────────────────────────────────────

function writeRobots() {
  fs.writeFileSync(path.join(distDir, 'robots.txt'), `User-agent: *
Allow: /
Disallow: /docs
Disallow: /r/

User-agent: GPTBot
Allow: /research/

User-agent: Claude-Web
Allow: /research/

User-agent: Googlebot
Allow: /

Sitemap: https://vanvlaenderen.org/sitemap.xml
`)
  console.log('🤖  robots.txt written')
}

prerender().catch(err => {
  console.error('Prerender failed:', err)
  process.exit(1)
})
