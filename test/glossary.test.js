'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const {
  register,
  highlight,
  collectTerms,
  collisions,
  collisionsHtml,
  relativeUrl,
  classifySection,
  groupTermsBySection,
  transformGlossaryNavigation,
  splitLeadParagraph,
  rebaseHtmlUrls,
  renderGlossaryIndexHtml,
  renderSectionPageHtml,
  renderTermPageHtml,
  buildSectionJson,
  buildTermJson,
  injectTermBreadcrumbs,
} = require('../lib/render.js').splitLeadParagraph
  ? { ...require('../lib/index.js'), ...require('../lib/render.js') }
  : require('../lib/index.js')

test('longest phrase wins and whole words only', () => {
  const out = highlight('<p>A user account, not a username.</p>', [
    { phrase: 'user account', href: '/ua', definition: '' },
    { phrase: 'user', href: '/u', definition: '' },
  ])
  assert.match(out, /href="\/ua"[^>]*>user account</)
  assert.doesNotMatch(out, /username<\/a>/)
})

test('skips code and existing links', () => {
  const out = highlight('<p><code>user</code> <a href="x">user</a></p>', [{ phrase: 'user', href: '/u', definition: '' }])
  assert.doesNotMatch(out, /glossary-term/)
})

test('imported terms carry the external class', () => {
  const out = highlight('<p>entity</p>', [{ phrase: 'entity', href: 'https://p/e', definition: 'd', external: true }])
  assert.match(out, /class="glossary-term glossary-term-external" href="https:\/\/p\/e" title="d"/)
})

test('collects terms with synonyms', () => {
  const files = [{ src: { family: 'page', relative: 'glossary/entity.adoc', module: 'ROOT', stem: 'entity' }, contents: Buffer.from('= entity\n:page-glossary-synonyms: organisation\n\nThe thing a user creates.\n') }]
  const [t] = collectTerms(files)
  assert.deepStrictEqual([t.title, t.synonyms, t.definition], ['entity', ['organisation'], 'The thing a user creates.'])
})

test('lists imported definitions of the same word', () => {
  const term = { title: 'entity', synonyms: ['organisation'] }
  const hits = collisions(term, [
    { term: 'Organisation', url: 'https://a.example/org', definition: 'd' },
    { term: 'user', url: 'https://a.example/u' },
  ])
  assert.strictEqual(hits.length, 1)
  assert.match(collisionsHtml(hits), /Also defined on other sites[\s\S]*https:\/\/a\.example\/org[\s\S]*a\.example/)
})

test('links are relative to the page', () => {
  assert.strictEqual(relativeUrl('/demo/index.html', '/demo/glossary/user.html'), 'glossary/user.html')
  assert.strictEqual(relativeUrl('/a/b/', '/a/glossary/user/'), '../glossary/user/')
  assert.strictEqual(relativeUrl('/a/', 'https://x/y'), 'https://x/y')
})

test('splitLeadParagraph and rebaseHtmlUrls isolate Paragraph 1 and rebase cross-links', () => {
  const adocBody = '<div class="paragraph">\n<p>Short <a href="../scope/">scope</a> lead.</p>\n</div>\n<div class="paragraph">\n<p>Extended detail referencing <a href="../../nomenclature/">Nomenclature</a>.</p>\n</div>'
  const { leadInnerHtml, restHtml } = splitLeadParagraph(adocBody)
  assert.strictEqual(leadInnerHtml, 'Short <a href="../scope/">scope</a> lead.')
  assert.strictEqual(restHtml, '<div class="paragraph">\n<p>Extended detail referencing <a href="../../nomenclature/">Nomenclature</a>.</p>\n</div>')

  const rebasedLead = rebaseHtmlUrls(leadInnerHtml, '/home/glossary/entity/', '/home/glossary/letters/e/')
  assert.strictEqual(rebasedLead, 'Short <a href="../../scope/">scope</a> lead.')

  const rebasedDetail = rebaseHtmlUrls(restHtml, '/home/glossary/entity/', '/home/glossary/')
  assert.match(rebasedDetail, /href="\.\.\/nomenclature\/"/)
})

test('classifySection and groupTermsBySection order numbers, A-Z, extended Latin, Greek, other letters, then symbols', () => {
  const sample = [
    { title: '@at' },
    { title: 'Ωmega' },
    { title: 'lambda' },
    { title: 'λ-calculus' },
    { title: '9-slice' },
    { title: '100-rule' },
    { title: 'entity' },
    { title: 'Élan' },
    { title: 'Æther' },
    { title: 'α-decay' },
    { title: 'Д-tree' },
    { title: '$var' },
  ]
  const groups = groupTermsBySection(sample)
  assert.deepStrictEqual(
    groups.map((g) => g.label),
    ['0–9', 'E', 'L', 'Æ', 'É', 'Α', 'Λ', 'Ω', 'Д', '$', '@']
  )
  assert.strictEqual(groups[0].slug, 'num')
  assert.strictEqual(groups[0].terms.length, 2)
  assert.strictEqual(classifySection('alpha').slug, 'a')
})

test('transformGlossaryNavigation hides individual terms, unwraps site-nav-tree Overview, and keeps only active sections', () => {
  const contexts = {
    glossaryByUrl: new Map([
      ['/home/glossary/', {
        glossaryUrl: '/home/glossary/',
        sections: [
          { label: '0–9', url: '/home/glossary/letters/num/' },
          { label: 'E', url: '/home/glossary/letters/e/' },
        ],
      }],
    ]),
    termUrls: new Set(['/home/glossary/entity/', '/home/glossary/42-rule/', '/home/glossary/user/']),
    sectionUrls: new Set(['/home/glossary/letters/num/', '/home/glossary/letters/e/']),
  }
  const forest = [
    {
      items: [
        {
          content: 'Home',
          url: '/home/',
          items: [
            { content: 'Nomenclature', url: '/home/nomenclature/' },
            {
              content: 'Glossary',
              items: [
                { content: 'Overview', url: '/home/glossary/' },
                { content: 'entity', url: '/home/glossary/entity/' },
                { content: 'user', url: '/home/glossary/user/' },
              ],
            },
            { content: 'Canonical page', url: '/home/canonical/' },
          ],
        },
      ],
    },
  ]

  const out = transformGlossaryNavigation(forest, contexts)
  const home = out[0].items[0]
  const glossary = home.items.find((i) => i.content === 'Glossary')
  assert.strictEqual(glossary.url, '/home/glossary/')
  assert.deepStrictEqual(glossary.items, [
    { content: '0–9', url: '/home/glossary/letters/num/', urlType: 'internal' },
    { content: 'E', url: '/home/glossary/letters/e/', urlType: 'internal' },
  ])
  assert.ok(home.items.some((i) => i.url === '/home/canonical/'))
})

test('render helpers emit inline expansion slots, preserved summary links, single-term direct view, and Glossary heading', () => {
  const sections = [
    {
      slug: 'num',
      label: '0–9',
      url: '/home/glossary/letters/num/',
      dataUrl: '/home/glossary/_data/sections/num.json',
      terms: [{ stem: '9-slice', title: '9-slice', synonyms: [], definition: 'Nine-patch.', url: '/home/glossary/9-slice/', dataUrl: '/home/glossary/_data/terms/9-slice.json' }],
    },
    {
      slug: 'e',
      label: 'E',
      url: '/home/glossary/letters/e/',
      dataUrl: '/home/glossary/_data/sections/e.json',
      terms: [{
        stem: 'entity',
        title: 'entity',
        synonyms: ['org unit'],
        definition: 'Ownership unit.',
        leadInnerHtml: 'Ownership unit defined in <a href="../../nomenclature/">Nomenclature</a>.',
        detailsHtml: '<div class="paragraph"><p>Subscriptions attach to entities.</p></div>',
        hasDetails: true,
        url: '/home/glossary/entity/',
        dataUrl: '/home/glossary/_data/terms/entity.json',
      }],
    },
  ]
  const idx = renderGlossaryIndexHtml({
    pageUrl: '/home/glossary/',
    glossaryUrl: '/home/glossary/',
    dataBaseUrl: '/home/glossary/_data/',
    sections,
  })
  assert.match(idx, /class="glossary-sections"/)
  assert.match(idx, /data-glossary-section="num"/)
  assert.match(idx, /data-glossary-section="e"/)
  assert.match(idx, /Select a section above to browse terms/)

  const secHtml = renderSectionPageHtml({
    pageUrl: '/home/glossary/letters/e/',
    glossaryUrl: '/home/glossary/',
    dataBaseUrl: '/home/glossary/_data/',
    sections,
    section: sections[1],
  })
  assert.match(secHtml, /glossary-section-box is-active"[^>]*data-glossary-section="e"/)
  assert.match(secHtml, /data-glossary-term="entity"/)
  assert.match(secHtml, /data-glossary-has-details="true"/)
  assert.match(secHtml, /<p class="glossary-term-summary">Ownership unit defined in <a href="\.\.\/\.\.\/\.\.\/nomenclature\/">Nomenclature<\/a>\.<\/p>/)
  assert.match(secHtml, /data-glossary-term-details="entity" hidden/)

  const termHtml = renderTermPageHtml({
    pageUrl: '/home/glossary/entity/',
    glossaryUrl: '/home/glossary/',
    dataBaseUrl: '/home/glossary/_data/',
    sections,
    section: sections[1],
    term: sections[1].terms[0],
  })
  assert.match(termHtml, /glossary-section-box is-parent-active"[^>]*data-glossary-section="e"/)
  assert.match(termHtml, /glossary-section-view--single/)
  assert.match(termHtml, /glossary-all-section-link[\s\S]*All E terms/)
  assert.match(termHtml, /class="glossary-term-item is-expanded" data-glossary-term-item="entity"/)
  assert.match(termHtml, /<p class="glossary-term-summary">Ownership unit defined in <a href="\.\.\/\.\.\/nomenclature\/">Nomenclature<\/a>\.<\/p>/)
  assert.match(termHtml, /<div class="glossary-term-details" data-glossary-term-details="entity"><div class="paragraph"><p>Subscriptions attach to entities\.<\/p><\/div><\/div>/)
  assert.doesNotMatch(termHtml, /Back to /)

  const secJson = buildSectionJson({ glossaryUrl: '/home/glossary/', section: sections[1] })
  assert.strictEqual(secJson.terms[0].summaryHtml, 'Ownership unit defined in <a href="../nomenclature/">Nomenclature</a>.')
  assert.strictEqual(secJson.terms[0].hasDetails, true)

  const termJson = buildTermJson({ glossaryUrl: '/home/glossary/', section: sections[1], term: sections[1].terms[0] })
  assert.strictEqual(termJson.summaryHtml, 'Ownership unit defined in <a href="../nomenclature/">Nomenclature</a>.')
  assert.strictEqual(termJson.detailsHtml, '<div class="paragraph"><p>Subscriptions attach to entities.</p></div>')
  assert.strictEqual(termJson.hasDetails, true)

  const crumbHtml = injectTermBreadcrumbs(
    '<h1 class="page valentus-page-title">entity</h1><nav class="breadcrumbs"><ul><li class="valentus-breadcrumb-home"><a href="../">Home</a></li><li class="valentus-breadcrumb-trail"><a href="../../nomenclature/">Nomenclature</a></li><li class="valentus-breadcrumb-sep">/</li><li class="valentus-breadcrumb-trail valentus-breadcrumb-trail--current"><span>entity</span></li></ul></nav>',
    { pageUrl: '/home/glossary/entity/', glossaryUrl: '/home/glossary/', section: sections[1] }
  )
  assert.match(crumbHtml, /<h1 class="page valentus-page-title">Glossary<\/h1>/)
  assert.match(crumbHtml, /<li class="valentus-breadcrumb-trail" data-glossary-crumb="1"><a class="valentus-breadcrumb-trail-link" href="\.\.\/">Glossary<\/a>/)
  assert.match(crumbHtml, /href="\.\.\/letters\/e\/">E<\/a>/)
})

test('CSS enforces flush-left hierarchy alignment, neutral section box ink, and muted underlined summary links', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'css', 'antora-glossary.css'), 'utf8')
  assert.match(css, /\.doc \.glossary-app ul\.glossary-term-list\s*\{[\s\S]*padding:\s*0;/)
  assert.match(css, /\.doc \.glossary-app a\.glossary-section-box\s*\{[\s\S]*color:\s*var\(--cs-ink,\s*var\(--valentus-ink,\s*inherit\)\)\s*!important;/)
  assert.match(css, /\.doc \.glossary-app \.glossary-term-summary a[\s\S]*color:\s*var\(--cs-ink-muted,\s*var\(--valentus-ink-muted,\s*inherit\)\)\s*!important;[\s\S]*text-decoration:\s*underline;/)
  assert.match(css, /\.doc \.glossary-app \.glossary-term-details[\s\S]*padding:\s*0;/)
})

test('full Antora lifecycle wires ui-bus, non-self highlighting in term summaries/details, JSON, hidden nav, and breadcrumbs', async () => {
  const listeners = {}
  const ctx = {
    once (name, fn) {
      listeners[name] = fn
    },
    getLogger () {
      return { info () {}, warn () {} }
    },
  }
  register.call(ctx, {
    config: { export: 'glossary.json' },
    playbook: { site: { url: 'https://docs.example.org' }, ui: { outputDir: '_' } },
  })

  const entityFile = {
    path: 'modules/ROOT/pages/glossary/entity.adoc',
    contents: Buffer.from('= entity\n:description: Ownership unit.\n\nAn organizational ownership unit linked to a seat.\n'),
    src: { path: 'modules/ROOT/pages/glossary/entity.adoc', basename: 'entity.adoc', stem: 'entity', extname: '.adoc', origin: {} },
  }
  const seatFile = {
    path: 'modules/ROOT/pages/glossary/seat.adoc',
    contents: Buffer.from('= seat\n:description: Licensed access slot.\n\nA licensed access slot.\n'),
    src: { path: 'modules/ROOT/pages/glossary/seat.adoc', basename: 'seat.adoc', stem: 'seat', extname: '.adoc', origin: {} },
  }
  const bucket = { name: 'home', version: '~', files: [entityFile, seatFile] }
  await listeners.contentAggregated({ contentAggregate: [bucket] })

  assert.match(entityFile.contents.toString('utf8'), /^:hide-page:$/m)
  assert.ok(bucket.files.some((f) => f.path === 'modules/ROOT/pages/glossary.adoc'))
  assert.ok(bucket.files.some((f) => f.path === 'modules/ROOT/pages/glossary/letters/e.adoc'))

  const partials = [
    { stem: 'head-meta', type: 'partial', contents: Buffer.from('<meta charset="utf-8">\n') },
    { stem: 'footer-scripts', type: 'partial', contents: Buffer.from('<script id="site-script" src="{{{uiRootPath}}}/js/site.js"></script>\n<script src="{{{uiRootPath}}}/js/soft-nav.js" defer></script>\n') },
  ]
  const uiAssets = []
  const uiCatalog = {
    findByType (t) {
      if (t === 'partial') return partials
      if (t === 'asset') return uiAssets
      return []
    },
    addFile (f) {
      uiAssets.push(f)
    },
  }
  listeners.contentClassified({ playbook: { ui: { outputDir: '_' } }, uiCatalog })

  assert.ok(uiAssets.some((f) => f.path === 'js/ui-bus.js'))
  assert.ok(uiAssets.some((f) => f.path === 'css/antora-glossary.css'))
  assert.ok(uiAssets.some((f) => f.path === 'js/antora-glossary.js'))
  const head = partials.find((p) => p.stem === 'head-meta').contents.toString('utf8')
  const foot = partials.find((p) => p.stem === 'footer-scripts').contents.toString('utf8')
  assert.match(head, /antora-glossary\.css/)
  assert.match(foot, /site\.js[\s\S]*ui-bus\.js[\s\S]*soft-nav\.js[\s\S]*antora-glossary\.js/)

  const glossaryPage = {
    src: { component: 'home', version: '~', module: 'ROOT', relative: 'glossary.adoc' },
    pub: { url: '/home/glossary/' },
    out: { path: 'home/glossary/index.html' },
    contents: Buffer.from('<p>old</p>'),
  }
  const letterEPage = {
    src: { component: 'home', version: '~', module: 'ROOT', relative: 'glossary/letters/e.adoc' },
    pub: { url: '/home/glossary/letters/e/' },
    out: { path: 'home/glossary/letters/e/index.html' },
    contents: Buffer.from('<p>old</p>'),
  }
  const letterSPage = {
    src: { component: 'home', version: '~', module: 'ROOT', relative: 'glossary/letters/s.adoc' },
    pub: { url: '/home/glossary/letters/s/' },
    out: { path: 'home/glossary/letters/s/index.html' },
    contents: Buffer.from('<p>old</p>'),
  }
  const entityPage = {
    src: { component: 'home', version: '~', module: 'ROOT', relative: 'glossary/entity.adoc' },
    pub: { url: '/home/glossary/entity/' },
    out: { path: 'home/glossary/entity/index.html' },
    contents: Buffer.from('<div class="paragraph"><p>An organizational ownership unit assigned a seat.</p></div><div class="paragraph"><p>Each entity tracks billing and seat limits separately from other entities.</p></div>'),
  }
  const seatPage = {
    src: { component: 'home', version: '~', module: 'ROOT', relative: 'glossary/seat.adoc' },
    pub: { url: '/home/glossary/seat/' },
    out: { path: 'home/glossary/seat/index.html' },
    contents: Buffer.from('<div class="paragraph"><p>A licensed access slot.</p></div>'),
  }
  const articlePage = {
    src: { component: 'home', version: '~', module: 'ROOT', relative: 'index.adoc' },
    pub: { url: '/home/' },
    out: { path: 'home/index.html' },
    contents: Buffer.from('<p>Every entity has storage.</p>'),
  }
  const allPages = [glossaryPage, letterEPage, letterSPage, entityPage, seatPage, articlePage]
  const contentCatalog = { getPages: () => allPages }

  listeners.documentsConverted({ contentCatalog })

  assert.match(articlePage.contents.toString('utf8'), /<a class="glossary-term" href="glossary\/entity\/"/)
  assert.match(glossaryPage.contents.toString('utf8'), /data-glossary-mode="index"/)
  // Section E summary links to sibling glossary term `seat` inside Paragraph 1, but never self-links `entity`
  const secEHtml = letterEPage.contents.toString('utf8')
  assert.match(secEHtml, /assigned a <a class="glossary-term" href="\.\.\/\.\.\/seat\/"[^>]*>seat<\/a>\./)
  assert.doesNotMatch(secEHtml, /class="glossary-term"[^>]*>entity<\/a>/)
  // Direct term page has Paragraphs 1 and 2 split cleanly (Paragraph 1 in summary, Paragraph 2 in details)
  const entHtml = entityPage.contents.toString('utf8')
  assert.match(entHtml, /class="glossary-term-summary">An organizational ownership unit assigned a <a class="glossary-term" href="\.\.\/seat\/"/)
  assert.match(entHtml, /data-glossary-term-details="entity"><div class="paragraph"><p>Each entity tracks billing and <a class="glossary-term" href="\.\.\/seat\/"/)

  const navCatalog = {
    getNavigation () {
      return [{
        items: [{
          content: 'Glossary',
          url: '/home/glossary/',
          items: [{ content: 'entity', url: '/home/glossary/entity/' }],
        }],
      }]
    },
  }
  listeners.navigationBuilt({ navigationCatalog: navCatalog })
  const nav = navCatalog.getNavigation('home', '~')
  assert.deepStrictEqual(nav[0].items[0].items, [
    { content: 'E', url: '/home/glossary/letters/e/', urlType: 'internal' },
    { content: 'S', url: '/home/glossary/letters/s/', urlType: 'internal' },
  ])

  entityPage.contents = Buffer.from('<h1 class="page valentus-page-title">entity</h1><ul><li class="valentus-breadcrumb-trail valentus-breadcrumb-trail--current"><span>entity</span></li></ul>' + entityPage.contents.toString('utf8'))
  listeners.pagesComposed({ contentCatalog })
  assert.match(entityPage.contents.toString('utf8'), /<h1 class="page valentus-page-title">Glossary<\/h1>/)
  assert.match(entityPage.contents.toString('utf8'), /data-glossary-crumb="1"/)

  const published = []
  listeners.beforePublish({ siteCatalog: { addFile: (f) => published.push(f) } })
  const paths = published.map((f) => f.out.path)
  assert.ok(paths.includes('glossary.json'))
  assert.ok(paths.includes('home/glossary/_data/sections/e.json'))
  assert.ok(paths.includes('home/glossary/_data/terms/entity.json'))
})

test('client runtime expands terms inline under short descriptions, switches siblings without accumulating details, and toggles back to section', async () => {
  const BUS_SRC = fs.readFileSync(require.resolve('@antora-supplemental/ui-bus/js/ui-bus.js'), 'utf8')
  const CLIENT_SRC = fs.readFileSync(path.join(__dirname, '..', 'ui', 'js', 'antora-glossary.js'), 'utf8')

  const sectionJson = {
    slug: 'e',
    label: 'E',
    href: 'letters/e/',
    terms: [
      {
        stem: 'edge',
        title: 'edge',
        synonyms: [],
        definition: 'Perimeter boundary.',
        summaryHtml: 'Perimeter boundary.',
        hasDetails: true,
        href: 'edge/',
        canonical: false,
        dataFile: '_data/terms/edge.json',
      },
      {
        stem: 'entity',
        title: 'entity',
        synonyms: [],
        definition: 'Ownership unit.',
        summaryHtml: 'Ownership unit defined in <a href="../nomenclature/">Nomenclature</a>.',
        hasDetails: true,
        href: 'entity/',
        canonical: false,
        dataFile: '_data/terms/entity.json',
      },
    ],
  }
  const termJsons = {
    edge: {
      stem: 'edge',
      title: 'edge',
      description: 'Perimeter boundary.',
      summaryHtml: 'Perimeter boundary.',
      detailsHtml: '<div class="paragraph"><p>Routing rules apply at edges.</p></div>',
      hasDetails: true,
      href: 'edge/',
      section: { slug: 'e', label: 'E', href: 'letters/e/', dataFile: '_data/sections/e.json' },
    },
    entity: {
      stem: 'entity',
      title: 'entity',
      description: 'Ownership unit.',
      summaryHtml: 'Ownership unit defined in <a href="../nomenclature/">Nomenclature</a>.',
      detailsHtml: '<div class="paragraph"><p>Subscriptions attach to entities.</p></div>',
      hasDetails: true,
      href: 'entity/',
      section: { slug: 'e', label: 'E', href: 'letters/e/', dataFile: '_data/sections/e.json' },
    },
  }

  class MiniEl {
    constructor (tag, attrs = {}, text = '') {
      this.tagName = tag.toUpperCase()
      this.children = []
      this.parentNode = null
      this._attrs = { ...attrs }
      this._text = text
      this._html = ''
      this._classes = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean))
      this.hidden = 'hidden' in attrs
      const self = this
      this.classList = {
        add: (...c) => c.forEach((x) => self._classes.add(x)),
        remove: (...c) => c.forEach((x) => self._classes.delete(x)),
        contains: (c) => self._classes.has(c),
        toggle: (c, f) => (f ? self._classes.add(c) : self._classes.delete(c)),
      }
    }
    get textContent () { return this._text + this.children.map((c) => c.textContent).join('') }
    set textContent (v) { this._text = String(v); this.children = [] }
    get innerHTML () { return this._html || this.children.map((c) => c.outerHTML || '').join('') }
    set innerHTML (v) {
      this._html = String(v)
      if (this === stage) {
        // Parse minimal DOM representation for interactive section list assertions
        if (this._html.includes('data-glossary-section-view="e"')) {
          stage._secView = new MiniEl('SECTION', { class: 'glossary-section-view', 'data-glossary-section-view': 'e' })
          stage._items = sectionJson.terms.map((t) => {
            const li = new MiniEl('LI', { class: 'glossary-term-item', 'data-glossary-term-item': t.stem })
            const link = new MiniEl('A', { class: 'glossary-term-link', href: t.href, 'data-glossary-term': t.stem })
            const summary = new MiniEl('P', { class: 'glossary-term-summary' })
            summary.innerHTML = t.summaryHtml
            const details = new MiniEl('DIV', { class: 'glossary-term-details', 'data-glossary-term-details': t.stem, hidden: '' })
            li._link = link
            li._details = details
            li._summary = summary
            li.appendChild(link)
            li.appendChild(summary)
            li.appendChild(details)
            stage._secView.appendChild(li)
            return li
          })
          stage.children = [stage._secView]
        } else {
          stage._secView = null
          stage._items = []
          stage.children = []
        }
      } else if (this.getAttribute('data-glossary-term-details') !== null) {
        this._links = []
        const m = /\bhref="([^"]+)"/.exec(this._html)
        if (m) this._links.push(new MiniEl('A', { href: m[1] }))
      }
    }
    getAttribute (k) { return k in this._attrs ? this._attrs[k] : null }
    setAttribute (k, v) { this._attrs[k] = String(v); if (k === 'class') this._classes = new Set(String(v).split(/\s+/).filter(Boolean)) }
    removeAttribute (k) { delete this._attrs[k]; if (k === 'hidden') this.hidden = false }
    appendChild (c) { c.parentNode = this; this.children.push(c); return c }
    contains () { return true }
    querySelectorAll (sel) {
      if (sel === 'a.glossary-section-box') return [boxE]
      if (sel === 'a.glossary-section-box, a.glossary-all-section-link') return [boxE]
      if (sel === 'a.glossary-back-link, a.glossary-term-link') return []
      if (sel === '[data-glossary-term-item]') return stage._items || []
      if (sel === '.glossary-term-item.is-expanded') return (stage._items || []).filter((li) => li.classList.contains('is-expanded'))
      if (sel === '[href]') return this._links || (this === stage ? [nomAnchor] : [])
      return []
    }
    querySelector (sel) {
      if (sel === '[data-glossary-stage]') return stage
      if (sel === '[data-glossary-section-view]') return stage._secView || null
      if (sel === '.glossary-section-view--single') return null
      if (sel === 'a.glossary-term-link') return this._link || null
      if (sel === '[data-glossary-term-details]') return this._details || null
      return null
    }
  }

  const boxE = new MiniEl('A', {
    class: 'glossary-section-box',
    href: 'letters/e/',
    'data-glossary-section': 'e',
    'data-glossary-label': 'E',
    'data-glossary-count': '2',
    'data-glossary-data': '_data/sections/e.json',
  })
  const nomAnchor = new MiniEl('A', { href: '../nomenclature/' })
  const stage = new MiniEl('DIV', { class: 'glossary-stage', 'data-glossary-stage': '' })
  stage._items = []
  const h1 = new MiniEl('H1', { class: 'page' }, 'Glossary')
  const app = new MiniEl('DIV', {
    class: 'glossary-app',
    'data-glossary-app': '',
    'data-glossary-mode': 'index',
    'data-glossary-base': './',
    'data-glossary-data-base': '_data/',
    'data-glossary-title': 'Glossary',
  })
  app.appendChild(boxE)
  app.appendChild(stage)

  const pushCalls = []
  const routeEvents = []
  const ctx = {
    document: {
      readyState: 'complete',
      title: 'Glossary :: Dev-Centr Docs',
      documentElement: { scrollTop: 0 },
      body: { scrollTop: 0 },
      scrollingElement: { scrollTop: 0 },
      addEventListener () {},
      createElement: (t) => new MiniEl(t),
      querySelector (sel) {
        if (sel === '[data-glossary-app]') return app
        if (sel === 'article.doc h1.page, article.doc h1[id].sect0, main.article h1.page') return h1
        return null
      },
      querySelectorAll () { return [] },
    },
    URL,
    console: { warn () {}, log () {} },
    history: {
      pushState: (s, t, u) => pushCalls.push({ s, u }),
    },
    scrollTo () {},
    fetch: async (url) => {
      if (url.endsWith('_data/sections/e.json')) return { ok: true, json: async () => sectionJson }
      if (url.endsWith('_data/terms/entity.json')) return { ok: true, json: async () => termJsons.entity }
      if (url.endsWith('_data/terms/edge.json')) return { ok: true, json: async () => termJsons.edge }
      throw new Error('Unexpected fetch: ' + url)
    },
    location: { href: 'http://hub.test/home/glossary/', origin: 'http://hub.test', pathname: '/home/glossary/' },
    addEventListener () {},
  }
  ctx.window = ctx
  vm.createContext(ctx)
  vm.runInContext(BUS_SRC, ctx)
  ctx.UiBus.events.on('nav:route', (d) => routeEvents.push(d))
  vm.runInContext(CLIENT_SRC, ctx)

  await ctx.AntoraGlossary.openSection('e', { push: true })
  assert.match(stage.innerHTML, /data-glossary-term="entity"/)
  assert.ok(boxE.classList.contains('is-active'))
  assert.strictEqual(nomAnchor.getAttribute('href'), '/home/nomenclature/')
  assert.strictEqual(pushCalls[0].u, '/home/glossary/letters/e/')

  // Expanding entity injects Paragraphs 2+ inline inside entity's item without duplicating Paragraph 1 or hiding edge
  await ctx.AntoraGlossary.openTerm('/home/glossary/_data/terms/entity.json', '/home/glossary/entity/', { push: true, toggle: true })
  const edgeItem = stage._items[0]
  const entityItem = stage._items[1]
  assert.ok(entityItem.classList.contains('is-expanded'))
  assert.strictEqual(entityItem._details.hidden, false)
  assert.strictEqual(entityItem._details.innerHTML, '<div class="paragraph"><p>Subscriptions attach to entities.</p></div>')
  assert.strictEqual(h1.textContent, 'Glossary')
  assert.ok(boxE.classList.contains('is-parent-active'))
  assert.strictEqual(pushCalls[1].u, '/home/glossary/entity/')
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.UiBus.state.get('nav.transient'))), {
    parentUrl: '/home/glossary/letters/e/',
    url: '/home/glossary/entity/',
    label: 'entity',
  })

  // Expanding sibling term `edge` collapses and empties `entity` so only one term's details stay mounted
  await ctx.AntoraGlossary.openTerm('/home/glossary/_data/terms/edge.json', '/home/glossary/edge/', { push: true, toggle: true })
  assert.ok(edgeItem.classList.contains('is-expanded'))
  assert.ok(!entityItem.classList.contains('is-expanded'))
  assert.strictEqual(entityItem._details.innerHTML, '')
  assert.strictEqual(entityItem._details.hidden, true)
  assert.strictEqual(pushCalls[2].u, '/home/glossary/edge/')

  // Clicking already-expanded `edge` with toggle=true collapses back to section route
  await ctx.AntoraGlossary.openTerm('/home/glossary/_data/terms/edge.json', '/home/glossary/edge/', { push: true, toggle: true })
  assert.ok(!edgeItem.classList.contains('is-expanded'))
  assert.strictEqual(app.getAttribute('data-glossary-mode'), 'section')
  assert.strictEqual(pushCalls[3].u, '/home/glossary/letters/e/')
  assert.strictEqual(ctx.UiBus.state.get('nav.transient'), null)

  // Back button / popstate claim returns to index cleanly
  const claim = { url: 'http://hub.test/home/glossary/', state: { glossary: true }, handled: false }
  ctx.UiBus.events.emit('nav:popstate', claim)
  assert.strictEqual(claim.handled, true)
  assert.strictEqual(h1.textContent, 'Glossary')
  assert.strictEqual(ctx.UiBus.state.get('nav.transient'), null)
  assert.strictEqual(routeEvents.length, 5)
})
