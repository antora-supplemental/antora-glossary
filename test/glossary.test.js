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
  renderGlossaryIndexHtml,
  renderSectionPageHtml,
  renderTermPageHtml,
  injectTermBreadcrumbs,
} = require('../lib/index.js')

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

test('render helpers emit horizontal section bar, lazy targets, and term breadcrumbs', () => {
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
      terms: [{ stem: 'entity', title: 'entity', synonyms: ['org unit'], definition: 'Ownership unit.', url: '/home/glossary/entity/', dataUrl: '/home/glossary/_data/terms/entity.json' }],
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

  const termHtml = renderTermPageHtml({
    pageUrl: '/home/glossary/entity/',
    glossaryUrl: '/home/glossary/',
    dataBaseUrl: '/home/glossary/_data/',
    sections,
    section: sections[1],
    term: sections[1].terms[0],
    bodyHtml: '<p>Ownership unit.</p>',
  })
  assert.match(termHtml, /glossary-section-box is-parent-active"[^>]*data-glossary-section="e"/)
  assert.match(termHtml, /class="glossary-back-link"[\s\S]*Back to <span class="glossary-back-label">E<\/span>/)

  const crumbHtml = injectTermBreadcrumbs(
    '<nav class="breadcrumbs"><ul><li class="valentus-breadcrumb-home"><a href="../">Home</a></li><li class="valentus-breadcrumb-trail"><a href="../../nomenclature/">Nomenclature</a></li><li class="valentus-breadcrumb-sep">/</li><li class="valentus-breadcrumb-trail valentus-breadcrumb-trail--current"><span>entity</span></li></ul></nav>',
    { pageUrl: '/home/glossary/entity/', glossaryUrl: '/home/glossary/', section: sections[1] }
  )
  assert.match(crumbHtml, /<li class="valentus-breadcrumb-trail" data-glossary-crumb="1"><a class="valentus-breadcrumb-trail-link" href="\.\.\/">Glossary<\/a>/)
  assert.match(crumbHtml, /href="\.\.\/letters\/e\/">E<\/a>/)
})

test('full Antora lifecycle wires ui-bus, section/term JSON, hidden nav, and breadcrumbs', async () => {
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
    contents: Buffer.from('= entity\n:description: Ownership unit.\n\nAn organizational ownership unit.\n'),
    src: { path: 'modules/ROOT/pages/glossary/entity.adoc', basename: 'entity.adoc', stem: 'entity', extname: '.adoc', origin: {} },
  }
  const bucket = { name: 'home', version: '~', files: [entityFile] }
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
  const entityPage = {
    src: { component: 'home', version: '~', module: 'ROOT', relative: 'glossary/entity.adoc' },
    pub: { url: '/home/glossary/entity/' },
    out: { path: 'home/glossary/entity/index.html' },
    contents: Buffer.from('<p>An organizational ownership unit.</p>'),
  }
  const articlePage = {
    src: { component: 'home', version: '~', module: 'ROOT', relative: 'index.adoc' },
    pub: { url: '/home/' },
    out: { path: 'home/index.html' },
    contents: Buffer.from('<p>Every entity has storage.</p>'),
  }
  const allPages = [glossaryPage, letterEPage, entityPage, articlePage]
  const contentCatalog = { getPages: () => allPages }

  listeners.documentsConverted({ contentCatalog })

  assert.match(articlePage.contents.toString('utf8'), /<a class="glossary-term" href="glossary\/entity\/"/)
  assert.match(glossaryPage.contents.toString('utf8'), /data-glossary-mode="index"/)
  assert.match(letterEPage.contents.toString('utf8'), /data-glossary-mode="section"/)
  assert.match(entityPage.contents.toString('utf8'), /data-glossary-mode="term"/)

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
  ])

  entityPage.contents = Buffer.from('<ul><li class="valentus-breadcrumb-trail valentus-breadcrumb-trail--current"><span>entity</span></li></ul>' + entityPage.contents.toString('utf8'))
  listeners.pagesComposed({ contentCatalog })
  assert.match(entityPage.contents.toString('utf8'), /data-glossary-crumb="1"/)

  const published = []
  listeners.beforePublish({ siteCatalog: { addFile: (f) => published.push(f) } })
  const paths = published.map((f) => f.out.path)
  assert.ok(paths.includes('glossary.json'))
  assert.ok(paths.includes('home/glossary/_data/sections/e.json'))
  assert.ok(paths.includes('home/glossary/_data/terms/entity.json'))
})

test('client runtime fetches section and term JSON, updates pushState, and emits UiBus nav:route / nav:popstate', async () => {
  const BUS_SRC = fs.readFileSync(require.resolve('@antora-supplemental/ui-bus/js/ui-bus.js'), 'utf8')
  const CLIENT_SRC = fs.readFileSync(path.join(__dirname, '..', 'ui', 'js', 'antora-glossary.js'), 'utf8')

  const sectionJson = {
    slug: 'e',
    label: 'E',
    href: 'letters/e/',
    terms: [
      {
        stem: 'entity',
        title: 'entity',
        synonyms: [],
        definition: 'Ownership unit.',
        href: 'entity/',
        canonical: false,
        dataFile: '_data/terms/entity.json',
      },
    ],
  }
  const termJson = {
    stem: 'entity',
    title: 'entity',
    description: 'Ownership unit.',
    href: 'entity/',
    section: { slug: 'e', label: 'E', href: 'letters/e/', dataFile: '_data/sections/e.json' },
    html: '<p>An organizational ownership unit. See <a href="../../nomenclature/">Nomenclature</a>.</p>',
  }

  class MiniEl {
    constructor (tag, attrs = {}, text = '') {
      this.tagName = tag
      this.children = []
      this.parentNode = null
      this._attrs = { ...attrs }
      this._text = text
      this._html = ''
      this._classes = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean))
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
    get innerHTML () { return this._html }
    set innerHTML (v) { this._html = String(v) }
    getAttribute (k) { return k in this._attrs ? this._attrs[k] : null }
    setAttribute (k, v) { this._attrs[k] = String(v); if (k === 'class') this._classes = new Set(String(v).split(/\s+/).filter(Boolean)) }
    removeAttribute (k) { delete this._attrs[k] }
    appendChild (c) { c.parentNode = this; this.children.push(c); return c }
    contains () { return true }
    querySelectorAll (sel) {
      if (sel === 'a.glossary-section-box') return [boxE]
      if (sel === '[href]') return [relAnchor]
      return []
    }
    querySelector (sel) {
      if (sel === '[data-glossary-stage]') return stage
      if (sel === '[data-glossary-term-body]') return stage
      return null
    }
  }

  const boxE = new MiniEl('A', {
    class: 'glossary-section-box',
    href: 'letters/e/',
    'data-glossary-section': 'e',
    'data-glossary-label': 'E',
    'data-glossary-count': '1',
    'data-glossary-data': '_data/sections/e.json',
  })
  const relAnchor = new MiniEl('A', { href: '../../nomenclature/' })
  const stage = new MiniEl('DIV', { class: 'glossary-stage', 'data-glossary-stage': '' })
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
      createElement: (t) => new MiniEl(t.toUpperCase()),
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
      if (url.endsWith('_data/terms/entity.json')) return { ok: true, json: async () => termJson }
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
  assert.strictEqual(pushCalls[0].u, '/home/glossary/letters/e/')
  assert.strictEqual(ctx.UiBus.state.get('nav.transient'), null)

  await ctx.AntoraGlossary.openTerm('/home/glossary/_data/terms/entity.json', '/home/glossary/entity/', { push: true })
  assert.match(stage.innerHTML, /data-glossary-term-view="entity"/)
  assert.ok(boxE.classList.contains('is-parent-active'))
  assert.strictEqual(h1.textContent, 'entity')
  assert.strictEqual(relAnchor.getAttribute('href'), '/home/nomenclature/')
  assert.strictEqual(pushCalls[1].u, '/home/glossary/entity/')
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.UiBus.state.get('nav.transient'))), {
    parentUrl: '/home/glossary/letters/e/',
    url: '/home/glossary/entity/',
    label: 'entity',
  })

  // Back button / popstate claim returns to index cleanly
  const claim = { url: 'http://hub.test/home/glossary/', state: { glossary: true }, handled: false }
  ctx.UiBus.events.emit('nav:popstate', claim)
  assert.strictEqual(claim.handled, true)
  assert.strictEqual(h1.textContent, 'Glossary')
  assert.strictEqual(ctx.UiBus.state.get('nav.transient'), null)
  assert.strictEqual(routeEvents.length, 3)
})
