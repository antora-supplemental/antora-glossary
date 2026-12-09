'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { ensureUiBus, appendFooterScriptAfter, addOrReplaceAsset } = require('@antora-supplemental/ui-bus/lib')
const { classifySection, groupTermsBySection } = require('./sections.js')
const { normalizeNavUrl, transformGlossaryNavigation } = require('./nav.js')
const {
  relativeUrl,
  glossaryDirUrl,
  splitLeadParagraph,
  renderGlossaryIndexHtml,
  renderSectionPageHtml,
  renderTermPageHtml,
  buildSectionJson,
  buildTermJson,
  injectTermBreadcrumbs,
} = require('./render.js')

const CSS_PATH = path.join(__dirname, '..', 'ui', 'css', 'antora-glossary.css')
const JS_PATH = path.join(__dirname, '..', 'ui', 'js', 'antora-glossary.js')

function appendStylesheetLink (uiCatalog, href) {
  const tag = `<link rel="stylesheet" href="{{{uiRootPath}}}/${href}">`
  const partials = uiCatalog.findByType('partial')
  for (const stem of ['head-meta', 'footer-content']) {
    const partial = partials.find((f) => f.stem === stem)
    if (!partial) continue
    const body = Buffer.isBuffer(partial.contents) ? partial.contents.toString('utf8') : String(partial.contents || '')
    if (body.includes(href)) return true
    partial.contents = Buffer.from(`${body.trim()}\n${tag}\n`)
    return true
  }
  return false
}

// Named first parameter: Antora passes { config, playbook } only when register declares one.
function register ({ config, playbook }) {
  config = config || {}
  const logger = this.getLogger ? this.getLogger('antora-glossary') : console
  const termsByComponent = new Map()
  const sectionsByComponent = new Map()
  const exported = []
  const jsonFiles = []
  const termPageMeta = new Map()
  const glossaryContexts = {
    glossaryByUrl: new Map(),
    termUrls: new Set(),
    sectionUrls: new Set(),
  }
  let imported = []
  const exportPath = config.export === false ? null : (typeof config.export === 'string' ? config.export : 'glossary.json')
  const siteUrl = ((playbook && playbook.site && playbook.site.url) || '').replace(/\/+$/, '')
  const cacheDir = path.join((playbook && playbook.runtime && playbook.runtime.cacheDir) || path.join(require('os').homedir(), '.cache', 'antora'), 'antora-glossary')

  this.once('contentAggregated', async ({ contentAggregate }) => {
    imported = await loadImports(config.imports || [], cacheDir, logger)
    if (process.env.ANTORA_GLOSSARY_DEBUG) logger.info('glossary: %d components, %d imported terms', contentAggregate.length, imported.length)
    // Antora 3 aggregates one bucket per component version; older shapes nest them under versions.
    const buckets = contentAggregate.flatMap((c) => (Array.isArray(c.versions) ? c.versions.map((v) => ({ name: c.name, ...v })) : [c]))
    for (const bucket of buckets) {
      const versionBucket = bucket.files ? bucket : contentAggregate.find((c) => c.name === bucket.name)
      const terms = collectTerms(versionBucket.files)
      const key = bucketKey(bucket.name, bucket.version)
      termsByComponent.set(key, terms)
      if (!terms.length) continue
      const sections = groupTermsBySection(terms)
      sectionsByComponent.set(key, sections)
      const moduleName = terms[0].module
      markTermFilesHidden(versionBucket.files, terms)
      addFile(versionBucket, moduleName, 'glossary.adoc', indexPageAdoc(sections), terms[0].origin)
      for (const sec of sections) {
        addFile(versionBucket, moduleName, 'glossary/letters/' + sec.slug + '.adoc', sectionPageAdoc(sec), terms[0].origin)
      }
    }
  })

  this.once('contentClassified', ({ playbook: classifiedPlaybook, uiCatalog }) => {
    const hasTerms = [...termsByComponent.values()].some((list) => list.length > 0)
    if (!hasTerms || !uiCatalog) return
    const out = (classifiedPlaybook && classifiedPlaybook.ui && classifiedPlaybook.ui.outputDir) || (playbook && playbook.ui && playbook.ui.outputDir) || '_'
    ensureUiBus(uiCatalog, out)
    if (fs.existsSync(CSS_PATH)) {
      addOrReplaceAsset(uiCatalog, out, 'css/antora-glossary.css', fs.readFileSync(CSS_PATH))
      appendStylesheetLink(uiCatalog, 'css/antora-glossary.css')
    }
    if (fs.existsSync(JS_PATH)) {
      addOrReplaceAsset(uiCatalog, out, 'js/antora-glossary.js', fs.readFileSync(JS_PATH))
      appendFooterScriptAfter(uiCatalog, 'js/antora-glossary.js', ['site-nav-tree-current.js', 'soft-nav.js', 'ui-bus.js'])
    }
  })

  // documentsConverted: page contents are the article body only, so highlights never touch the nav or header.
  this.once('documentsConverted', ({ contentCatalog }) => {
    const pages = contentCatalog.getPages((p) => p.pub)
    const links = new Map()
    const pagesByBucket = new Map()

    for (const page of pages) {
      if (!page.src) continue
      const key = bucketKey(page.src.component, page.src.version)
      if (!pagesByBucket.has(key)) pagesByBucket.set(key, [])
      pagesByBucket.get(key).push(page)
    }

    for (const [key, terms] of termsByComponent.entries()) {
      if (!terms.length) continue
      const bucketPages = pagesByBucket.get(key) || []
      const sections = sectionsByComponent.get(key) || groupTermsBySection(terms)
      const glossaryPage = bucketPages.find((p) => p.src && p.src.relative === 'glossary.adoc')
      const glossaryUrl = glossaryPage && glossaryPage.pub ? glossaryPage.pub.url : ''
      const dataBaseOut = dataOutDirFor(glossaryPage && glossaryPage.out && glossaryPage.out.path)
      const dataBaseUrl = glossaryUrl ? glossaryDirUrl(glossaryUrl) + '_data/' : ''

      for (const sec of sections) {
        const secRel = 'glossary/letters/' + sec.slug + '.adoc'
        const secPage = bucketPages.find((p) => p.src && p.src.relative === secRel)
        sec.page = secPage || null
        sec.url = secPage && secPage.pub ? secPage.pub.url : ''
        sec.dataUrl = dataBaseUrl ? dataBaseUrl + 'sections/' + encodeURIComponent(sec.slug) + '.json' : ''
        sec.dataOutPath = dataBaseOut ? dataBaseOut + '/sections/' + sec.slug + '.json' : ''
        if (sec.url) glossaryContexts.sectionUrls.add(normalizeNavUrl(sec.url))
      }

      for (const sec of sections) {
        for (const term of sec.terms) {
          const page = bucketPages.find((p) => p.src && p.src.relative === term.relative)
          if (!page || !page.pub) continue
          term.page = page
          term.url = page.pub.url
          term.dataUrl = dataBaseUrl ? dataBaseUrl + 'terms/' + encodeURIComponent(term.stem) + '.json' : ''
          term.dataOutPath = dataBaseOut ? dataBaseOut + '/terms/' + term.stem + '.json' : ''
          glossaryContexts.termUrls.add(normalizeNavUrl(page.pub.url))
          links.set(key + '|' + term.stem, page.pub.url)

          const clashes = collisions(term, imported)
          if (clashes.length && !page.contents.toString().includes('glossary-collisions')) {
            page.contents = Buffer.from(page.contents.toString() + collisionsHtml(clashes))
          }
          exported.push({
            term: term.title,
            synonyms: term.synonyms,
            definition: term.definition,
            url: siteUrl + page.pub.url,
            component: page.src.component,
            version: page.src.version,
          })

          if (term.canonical) {
            const target = pages.find((p) => p.pub && canonicalMatch(term.canonical, p))
            if (target) {
              term.canonicalUrl = target.pub.url
              links.set(key + '|canonical|' + term.stem, target.pub.url)
              const back = '<p class="glossary-backlink">Glossary: <a href="' + escapeAttr(relativeUrl(target.pub.url, page.pub.url)) + '">' + escapeAttr(term.title) + '</a></p>'
              if (!target.contents.toString().includes('glossary-backlink')) {
                target.contents = Buffer.from(back + target.contents.toString())
              } else if (!target.contents.toString().includes(escapeAttr(relativeUrl(target.pub.url, page.pub.url)))) {
                target.contents = Buffer.from(target.contents.toString().replace('</p>', '</p>' + back, 1))
              }
            }
          }
        }
      }

      for (const sec of sections) {
        for (const term of sec.terms) {
          const page = term.page
          if (!page || !page.pub) continue
          const phrases = buildHighlightPhrases(key, terms, imported, links, page.pub.url, term)
          const rawBodyHtml = highlight(page.contents.toString('utf8'), phrases)
          const { leadInnerHtml, restHtml } = splitLeadParagraph(rawBodyHtml)
          term.leadInnerHtml = leadInnerHtml
          term.detailsHtml = restHtml
          term.hasDetails = Boolean(restHtml.trim())
          term.fullBodyHtml = rawBodyHtml
          if (!term.definition && leadInnerHtml) {
            term.definition = stripHtmlText(leadInnerHtml).slice(0, 240)
          }

          if (term.dataOutPath && glossaryUrl && sec.url) {
            jsonFiles.push({
              outPath: term.dataOutPath,
              body: buildTermJson({ glossaryUrl, section: sec, term, bodyHtml: rawBodyHtml }),
            })
          }
          if (glossaryUrl && sec.url) {
            page.contents = Buffer.from(renderTermPageHtml({
              pageUrl: page.pub.url,
              glossaryUrl,
              dataBaseUrl,
              sections,
              section: sec,
              term,
              bodyHtml: rawBodyHtml,
            }))
            termPageMeta.set(page, { glossaryUrl, section: sec, term })
          }
        }
      }

      if (glossaryPage && glossaryUrl) {
        glossaryContexts.glossaryByUrl.set(normalizeNavUrl(glossaryUrl), {
          glossaryUrl,
          sections: sections.filter((s) => s.url).map((s) => ({ label: s.label, url: s.url })),
        })
        glossaryPage.contents = Buffer.from(renderGlossaryIndexHtml({
          pageUrl: glossaryUrl,
          glossaryUrl,
          dataBaseUrl,
          sections,
        }))
        for (const sec of sections) {
          if (sec.page && sec.url) {
            sec.page.contents = Buffer.from(renderSectionPageHtml({
              pageUrl: sec.url,
              glossaryUrl,
              dataBaseUrl,
              sections,
              section: sec,
            }))
          }
          if (sec.dataOutPath) {
            jsonFiles.push({
              outPath: sec.dataOutPath,
              body: buildSectionJson({ glossaryUrl, section: sec }),
            })
          }
        }
      }
    }

    for (const page of pages) {
      if (!page.contents || !page.pub) continue
      const rel = (page.src && page.src.relative) || ''
      if (rel === 'glossary.adoc' || rel.startsWith('glossary/')) continue
      const key = bucketKey(page.src.component, page.src.version)
      const terms = termsByComponent.get(key) || []
      if (!terms.length && !imported.length) continue
      const phrases = buildHighlightPhrases(key, terms, imported, links, page.pub.url, null)
      page.contents = Buffer.from(highlight(page.contents.toString(), phrases))
    }
  })

  this.once('navigationBuilt', ({ navigationCatalog }) => {
    if (!navigationCatalog || typeof navigationCatalog.getNavigation !== 'function') return
    if (!glossaryContexts.glossaryByUrl.size && !glossaryContexts.termUrls.size) return
    const originalGet = navigationCatalog.getNavigation.bind(navigationCatalog)
    navigationCatalog.getNavigation = (component, version) =>
      transformGlossaryNavigation(originalGet(component, version), glossaryContexts)
  })

  this.once('pagesComposed', ({ contentCatalog }) => {
    if (!termPageMeta.size) return
    for (const page of contentCatalog.getPages((p) => p.out)) {
      const meta = termPageMeta.get(page)
      if (!meta || !page.contents || !page.pub) continue
      const html = Buffer.isBuffer(page.contents) ? page.contents.toString('utf8') : String(page.contents)
      page.contents = Buffer.from(injectTermBreadcrumbs(html, {
        pageUrl: page.pub.url,
        glossaryUrl: meta.glossaryUrl,
        section: meta.section,
      }))
    }
  })

  this.once('beforePublish', ({ siteCatalog }) => {
    if (exportPath && exported.length) {
      if (!siteUrl) logger.warn('site.url is not set; exported glossary URLs are site-relative and cannot be imported by other sites')
      const body = { format: 'antora-glossary/1', site: siteUrl, terms: exported }
      siteCatalog.addFile({ contents: Buffer.from(JSON.stringify(body, null, 2) + '\n'), out: { path: exportPath } })
    }
    for (const file of jsonFiles) {
      siteCatalog.addFile({ contents: Buffer.from(JSON.stringify(file.body) + '\n'), out: { path: file.outPath } })
    }
  })
}

function buildHighlightPhrases (key, terms, imported, links, pageUrl, excludeTerm) {
  const excluded = new Set()
  if (excludeTerm) {
    for (const p of [excludeTerm.title, ...(excludeTerm.synonyms || [])]) {
      if (p) excluded.add(p.toLowerCase())
    }
  }
  const phrases = []
  const seen = new Set()
  for (const term of terms) {
    if (excludeTerm && term.stem === excludeTerm.stem) continue
    const href = links.get(key + '|canonical|' + term.stem) || links.get(key + '|' + term.stem)
    if (!href) continue
    for (const phrase of [term.title, ...(term.synonyms || [])]) {
      if (!phrase) continue
      const lower = phrase.toLowerCase()
      if (excluded.has(lower) || seen.has(lower)) continue
      seen.add(lower)
      phrases.push({ phrase, href: relativeUrl(pageUrl, href), definition: term.definition })
    }
  }
  for (const entry of imported) {
    for (const phrase of [entry.term, ...(entry.synonyms || [])]) {
      if (!phrase) continue
      const lower = phrase.toLowerCase()
      if (excluded.has(lower) || seen.has(lower)) continue
      seen.add(lower)
      phrases.push({ phrase, href: entry.url, definition: entry.definition || '', external: true })
    }
  }
  phrases.sort((a, b) => b.phrase.length - a.phrase.length)
  return phrases
}

function stripHtmlText (html) {
  return String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

function dataOutDirFor (outPath) {
  if (!outPath) return ''
  if (outPath.endsWith('/index.html')) return outPath.slice(0, -'/index.html'.length) + '/_data'
  if (outPath.endsWith('.html')) return outPath.slice(0, -'.html'.length) + '/_data'
  return path.posix.join(path.posix.dirname(outPath), '_data')
}

function collisions (term, imported) {
  const words = new Set([term.title, ...term.synonyms].map((w) => w.toLowerCase()))
  return imported.filter((e) => [e.term, ...(e.synonyms || [])].some((w) => w && words.has(w.toLowerCase())))
}

function collisionsHtml (clashes) {
  const items = clashes.map((e) => {
    let host = ''
    try { host = new URL(e.url).host } catch (_) {}
    const def = e.definition ? ' &#8212; ' + escapeAttr(e.definition) : ''
    return '<li><a class="glossary-term-external" href="' + escapeAttr(e.url) + '">' + escapeAttr(e.term) + '</a>' + (host ? ' <span class="glossary-collision-site">(' + escapeAttr(host) + ')</span>' : '') + def + '</li>'
  })
  return '<div class="sect1 glossary-collisions"><h2 id="_also_defined_elsewhere">Also defined on other sites</h2><div class="sectionbody"><p>This site uses its own definition. These imported glossaries define the same word:</p><ul>' + items.join('') + '</ul></div></div>'
}

function bucketKey (name, version) {
  return name + '@' + (version == null || version === '~' ? '' : String(version))
}

// Header values may reference environment variables as ${env:NAME}, so tokens stay out of the playbook.
function expandEnv (value) {
  return String(value).replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, n) => process.env[n] || '')
}

async function readIndex (item, url) {
  if (/^file:/i.test(url)) return JSON.parse(fs.readFileSync(require('url').fileURLToPath(url), 'utf8'))
  if (!/^https?:/i.test(url)) return JSON.parse(fs.readFileSync(path.resolve(url), 'utf8'))
  const headers = {}
  for (const [k, v] of Object.entries((item && item.headers) || {})) headers[k] = expandEnv(v)
  const res = await fetch(url, { headers })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return res.json()
}

async function loadImports (imports, cacheDir, logger) {
  const out = []
  for (const item of imports) {
    const url = typeof item === 'string' ? item : item && item.url
    if (!url) continue
    const file = path.join(cacheDir, crypto.createHash('sha1').update(url).digest('hex') + '.json')
    let data = null
    try {
      data = await readIndex(item, url)
      fs.mkdirSync(cacheDir, { recursive: true })
      fs.writeFileSync(file, JSON.stringify(data))
    } catch (err) {
      if (fs.existsSync(file)) {
        logger.warn('glossary import ' + url + ' failed (' + err.message + '); using cached copy')
        data = JSON.parse(fs.readFileSync(file, 'utf8'))
      } else {
        logger.warn('glossary import ' + url + ' failed (' + err.message + '); skipping')
        continue
      }
    }
    for (const t of (data && data.terms) || []) {
      if (t && t.term && /^https?:\/\//.test(t.url || '')) out.push(t)
    }
  }
  return out
}

// Runs at contentAggregated, before classification, so module and relative path come from file.path.
const TERM_PATH_RX = /^modules\/([^/]+)\/pages\/(glossary\/(?!letters\/)[^]+\.adoc)$/

function collectTerms (files) {
  const terms = []
  for (const file of files) {
    const src = file.src || {}
    let module = src.module
    let rel = src.relative
    if (!(src.family === 'page' && rel)) {
      const m = TERM_PATH_RX.exec(file.path || src.path || '')
      if (!m) continue
      module = m[1]
      rel = m[2]
    }
    if (!rel.startsWith('glossary/') || rel.startsWith('glossary/letters/') || rel === 'glossary.adoc') continue
    const raw = file.contents ? file.contents.toString('utf8') : ''
    const stem = rel.split('/').pop().replace(/\.adoc$/, '')
    const title = titleOf(raw) || stem
    terms.push({
      module,
      relative: rel,
      stem,
      origin: src.origin,
      title,
      section: classifySection(title),
      synonyms: synonymsOf(raw),
      canonical: canonicalOf(raw),
      definition: definitionOf(raw),
    })
  }
  terms.sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }))
  return terms
}

function markTermFilesHidden (files, terms) {
  const byRel = new Set(terms.map((t) => 'modules/' + t.module + '/pages/' + t.relative))
  for (const file of files) {
    const filePath = file.path || (file.src && file.src.path) || ''
    if (!byRel.has(filePath) || !file.contents) continue
    const raw = file.contents.toString('utf8')
    if (/^:(?:hide-page|hide-from-navtree|page-nav-hidden):/m.test(raw)) continue
    const lines = raw.split(/\r?\n/)
    const titleIdx = lines.findIndex((l) => l.startsWith('= '))
    if (titleIdx >= 0) {
      lines.splice(titleIdx + 1, 0, ':hide-page:')
      file.contents = Buffer.from(lines.join('\n'))
    }
  }
}

function titleOf (raw) {
  const line = raw.split(/\r?\n/).find((l) => l.startsWith('= '))
  return line ? line.slice(2).trim() : ''
}

function attributeOf (raw, name) {
  const prefix = ':' + name + ':'
  const line = raw.split(/\r?\n/).find((l) => l.startsWith(prefix))
  return line ? line.slice(prefix.length).trim() : ''
}

function synonymsOf (raw) {
  const line = attributeOf(raw, 'page-glossary-synonyms')
  if (!line) return []
  return line.split(',').map((s) => s.trim()).filter(Boolean)
}

function canonicalOf (raw) {
  return attributeOf(raw, 'page-glossary-canonical')
}

function definitionOf (raw) {
  const lines = raw.split(/\r?\n/)
  let started = false
  const buf = []
  for (const line of lines) {
    if (!started) {
      if (line.startsWith('=') || line.startsWith(':') || line.trim() === '') continue
      started = true
    }
    if (line.trim() === '') break
    buf.push(line.trim())
  }
  return buf
    .join(' ')
    .replace(/xref:[^\s[]+\[([^\]]*)\]/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .slice(0, 240)
}

function indexPageAdoc (sections) {
  const lines = [
    '= Glossary',
    ':description: Browse glossary terms by starting character.',
    ':navtitle: Glossary',
    '',
    'Select a section to browse terms.',
    '',
  ]
  for (const sec of sections) {
    lines.push('* xref:glossary/letters/' + sec.slug + '.adoc[' + sec.label + ']')
  }
  lines.push('')
  return lines.join('\n')
}

function sectionPageAdoc (section) {
  const lines = [
    '= Glossary',
    ':description: Glossary terms under ' + section.label + '.',
    ':navtitle: ' + section.label,
    '',
    'Terms under ' + section.label + '.',
    '',
  ]
  for (const term of section.terms) {
    const def = term.definition ? ' -- ' + term.definition : ''
    const target = term.canonical || term.relative
    const extra = term.synonyms.length ? ' (' + term.synonyms.join(', ') + ')' : ''
    lines.push('* xref:' + target + '[' + term.title + ']' + extra + def)
  }
  lines.push('')
  return lines.join('\n')
}

function addFile (versionBucket, moduleName, relative, contents, origin) {
  const filePath = 'modules/' + moduleName + '/pages/' + relative
  const basename = relative.split('/').pop()
  const existing = versionBucket.files.find((f) => f.path === filePath)
  if (existing) {
    existing.contents = Buffer.from(contents)
    return
  }
  versionBucket.files.push({
    path: filePath,
    contents: Buffer.from(contents),
    src: { path: filePath, basename, stem: basename.replace(/\.adoc$/, ''), extname: '.adoc', origin },
  })
}

function highlight (html, phrases) {
  if (!phrases.length) return html
  const parts = html.split(/(<[^>]+>)/g)
  let skip = 0
  const skipTags = /^(?:a|code|pre|script|style|kbd|samp)\b/i
  const byPhrase = new Map()
  for (const item of phrases) if (!byPhrase.has(item.phrase.toLowerCase())) byPhrase.set(item.phrase.toLowerCase(), item)
  const re = new RegExp('(?<![\\w-])(?:' + phrases.map((p) => escapeRe(p.phrase)).join('|') + ')(?![\\w-])', 'gi')
  return parts.map((part) => {
    if (part.startsWith('<')) {
      const open = /^<([a-zA-Z0-9]+)/.exec(part)
      const close = /^<\/([a-zA-Z0-9]+)/.exec(part)
      if (open && skipTags.test(open[1]) && !part.endsWith('/>')) skip++
      else if (close && skipTags.test(close[1]) && skip) skip--
      return part
    }
    if (skip || !part) return part
    return part.replace(re, (match) => {
      const item = byPhrase.get(match.toLowerCase())
      const title = item.definition ? ' title="' + escapeAttr(item.definition) + '"' : ''
      const cls = item.external ? 'glossary-term glossary-term-external' : 'glossary-term'
      return '<a class="' + cls + '" href="' + escapeAttr(item.href) + '"' + title + '>' + match + '</a>'
    })
  }).join('')
}

function canonicalMatch (canonical, page) {
  const rel = (page.src && page.src.relative) || ''
  const cleaned = canonical.replace(/^xref:/, '').replace(/\[.*$/, '').replace(/\.adoc$/, '').replace(/#.*$/, '')
  return rel === cleaned + '.adoc' || rel === cleaned
}

function escapeRe (s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function escapeAttr (s) {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

module.exports = {
  register,
  collectTerms,
  highlight,
  collisions,
  collisionsHtml,
  relativeUrl,
  classifySection,
  groupTermsBySection,
  transformGlossaryNavigation,
  splitLeadParagraph,
  renderGlossaryIndexHtml,
  renderSectionPageHtml,
  renderTermPageHtml,
  buildSectionJson,
  buildTermJson,
  injectTermBreadcrumbs,
}
