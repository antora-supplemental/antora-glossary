/**
 * Antora Glossary client runtime.
 *
 * Dynamically loads section and term views into [data-glossary-stage] via
 * lightweight per-section and per-term JSON files, updates URL routes with
 * history.pushState, and coordinates transient nav-tree nodes over UiBus.
 */
;(function (global) {
  'use strict'

  var sectionCache = new Map()
  var termCache = new Map()
  var requestSeq = 0
  var busBound = false
  var webMcpRegistered = false

  function normalizePath (href) {
    if (!href) return ''
    try {
      var u = new URL(href, global.location.href)
      var p = u.pathname || '/'
      p = p.replace(/\/index\.html$/i, '/')
      if (p.length > 1) p = p.replace(/\/+$/, '/') || '/'
      return p
    } catch (e) {
      return String(href).split(/[?#]/)[0]
    }
  }

  function resolveUrl (raw, base) {
    if (!raw) return ''
    try {
      return new URL(raw, base || global.location.href).href
    } catch (e) {
      return raw
    }
  }

  function toPathOnly (abs) {
    try {
      var u = new URL(abs, global.location.href)
      if (u.origin !== global.location.origin) return abs
      return u.pathname + u.search + u.hash
    } catch (e) {
      return abs
    }
  }

  function escapeHtml (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
  }

  function hasModifier (ev) {
    return !!(ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || (ev.button && ev.button !== 0))
  }

  function currentApp () {
    return document.querySelector ? document.querySelector('[data-glossary-app]') : null
  }

  function glossaryDirAbs (baseAbs) {
    try {
      var u = new URL(baseAbs)
      var p = u.pathname
      if (p.endsWith('/index.html')) u.pathname = p.slice(0, -'index.html'.length)
      else if (p.endsWith('.html')) u.pathname = p.slice(0, -'.html'.length) + '/'
      else if (!p.endsWith('/')) u.pathname = p + '/'
      return u.href
    } catch (e) {
      return baseAbs
    }
  }

  function freezeApp (app) {
    if (!app) return
    if (app.getAttribute('data-glossary-frozen') === '1') return
    var originUrl = global.location.href
    var baseAbs = resolveUrl(app.getAttribute('data-glossary-base') || './', originUrl)
    var dirAbs = glossaryDirAbs(baseAbs)
    var dataBaseAbs = resolveUrl(app.getAttribute('data-glossary-data-base') || '_data/', dirAbs)

    app._glossaryBaseAbs = baseAbs
    app._glossaryDirAbs = dirAbs
    app._glossaryDataBaseAbs = dataBaseAbs

    var secUrl = app.getAttribute('data-glossary-section-url')
    if (secUrl) app.setAttribute('data-glossary-section-url', toPathOnly(resolveUrl(secUrl, originUrl)))
    var termUrl = app.getAttribute('data-glossary-term-url')
    if (termUrl) app.setAttribute('data-glossary-term-url', toPathOnly(resolveUrl(termUrl, originUrl)))
    app.setAttribute('data-glossary-base', toPathOnly(baseAbs))
    app.setAttribute('data-glossary-data-base', toPathOnly(dataBaseAbs))

    app.querySelectorAll('a.glossary-section-box').forEach(function (a) {
      var href = a.getAttribute('href')
      var dataHref = a.getAttribute('data-glossary-data')
      if (href) a.setAttribute('href', toPathOnly(resolveUrl(href, originUrl)))
      if (dataHref) a.setAttribute('data-glossary-data', toPathOnly(resolveUrl(dataHref, originUrl)))
    })
    app.querySelectorAll('a.glossary-back-link, a.glossary-term-link').forEach(function (a) {
      var href = a.getAttribute('href')
      var secData = a.getAttribute('data-glossary-data')
      var termData = a.getAttribute('data-glossary-term-data')
      if (href) a.setAttribute('href', toPathOnly(resolveUrl(href, originUrl)))
      if (secData) a.setAttribute('data-glossary-data', toPathOnly(resolveUrl(secData, originUrl)))
      if (termData) a.setAttribute('data-glossary-term-data', toPathOnly(resolveUrl(termData, originUrl)))
    })

    app.setAttribute('data-glossary-frozen', '1')
  }

  function absolutizeFragment (rootEl, baseAbs) {
    if (!rootEl || !rootEl.querySelectorAll) return
    ;['href', 'src'].forEach(function (attr) {
      rootEl.querySelectorAll('[' + attr + ']').forEach(function (el) {
        var raw = el.getAttribute(attr)
        if (!raw || raw.charAt(0) === '#' || raw.indexOf('mailto:') === 0 || raw.indexOf('javascript:') === 0) return
        try {
          var resolved = new URL(raw, baseAbs)
          if (resolved.origin === global.location.origin) {
            el.setAttribute(attr, resolved.pathname + resolved.search + resolved.hash)
          } else {
            el.setAttribute(attr, resolved.href)
          }
        } catch (e) { /* leave as-is */ }
      })
    })
  }

  function setPageTitle (pageTitle) {
    var cur = document.title || ''
    var idx = cur.indexOf(' :: ')
    var suffix = idx >= 0 ? cur.slice(idx) : ''
    var next = pageTitle + suffix
    document.title = next
    return next
  }

  function setArticleHeading (text) {
    var h1 = document.querySelector('article.doc h1.page, article.doc h1[id].sect0, main.article h1.page')
    if (h1) h1.textContent = text
  }

  function makeBreadcrumbSep (doc) {
    var sep = doc.createElement('li')
    sep.className = 'valentus-breadcrumb-sep'
    sep.setAttribute('aria-hidden', 'true')
    sep.textContent = '/'
    return sep
  }

  function syncBreadcrumbs (app, mode, info) {
    var list = document.querySelector('nav.breadcrumbs ul, .valentus-breadcrumbs ul')
    if (!list) return
    var doc = list.ownerDocument || document
    var basePath = normalizePath(app._glossaryBaseAbs)
    var children = [].slice.call(list.children || [])

    // Find the earliest trail crumb for Glossary (by href or current text).
    var cutIdx = -1
    for (var i = 0; i < children.length; i++) {
      var li = children[i]
      if (!li.classList || !li.classList.contains('valentus-breadcrumb-trail')) continue
      var a = li.querySelector('a')
      if (a && normalizePath(resolveUrl(a.getAttribute('href'), global.location.href)) === basePath) {
        cutIdx = i
        break
      }
      if (li.classList.contains('valentus-breadcrumb-trail--current')) {
        var span = li.querySelector('.valentus-breadcrumb-trail-text, span')
        var txt = span ? String(span.textContent || '').trim() : ''
        if (txt === 'Glossary') {
          cutIdx = i
          break
        }
      }
    }
    if (cutIdx < 0) return

    while (list.children.length > cutIdx) {
      list.removeChild(list.lastElementChild)
    }

    if (mode === 'index') {
      var cur = doc.createElement('li')
      cur.className = 'valentus-breadcrumb-trail valentus-breadcrumb-trail--current'
      var sp = doc.createElement('span')
      sp.className = 'valentus-breadcrumb-trail-text'
      sp.setAttribute('aria-current', 'page')
      sp.textContent = 'Glossary'
      cur.appendChild(sp)
      list.appendChild(cur)
      return
    }

    var gLi = doc.createElement('li')
    gLi.className = 'valentus-breadcrumb-trail'
    var gA = doc.createElement('a')
    gA.className = 'valentus-breadcrumb-trail-link'
    gA.setAttribute('href', toPathOnly(app._glossaryBaseAbs))
    gA.textContent = 'Glossary'
    gLi.appendChild(gA)
    list.appendChild(gLi)
    list.appendChild(makeBreadcrumbSep(doc))

    if (mode === 'section') {
      var sCur = doc.createElement('li')
      sCur.className = 'valentus-breadcrumb-trail valentus-breadcrumb-trail--current'
      var sSp = doc.createElement('span')
      sSp.className = 'valentus-breadcrumb-trail-text'
      sSp.setAttribute('aria-current', 'page')
      sSp.textContent = info.sectionLabel
      sCur.appendChild(sSp)
      list.appendChild(sCur)
      return
    }

    var sLi = doc.createElement('li')
    sLi.className = 'valentus-breadcrumb-trail'
    sLi.setAttribute('data-glossary-crumb', '1')
    var sA = doc.createElement('a')
    sA.className = 'valentus-breadcrumb-trail-link'
    sA.setAttribute('href', toPathOnly(info.sectionUrl))
    sA.textContent = info.sectionLabel
    sLi.appendChild(sA)
    list.appendChild(sLi)
    list.appendChild(makeBreadcrumbSep(doc))

    var tCur = doc.createElement('li')
    tCur.className = 'valentus-breadcrumb-trail valentus-breadcrumb-trail--current'
    var tSp = doc.createElement('span')
    tSp.className = 'valentus-breadcrumb-trail-text'
    tSp.setAttribute('aria-current', 'page')
    tSp.textContent = info.termTitle
    tCur.appendChild(tSp)
    list.appendChild(tCur)
  }

  function rebuildPageToc () {
    if (global.ValentusPageToc && typeof global.ValentusPageToc.rebuild === 'function') {
      try { global.ValentusPageToc.rebuild() } catch (e) { /* ignore */ }
    }
  }

  function scrollArticleToTop () {
    var host =
      document.querySelector('main.article .content') ||
      document.querySelector('main.article') ||
      document.querySelector('article.doc')
    if (host) host.scrollTop = 0
    if (typeof global.scrollTo === 'function') global.scrollTo(0, 0)
    if (document.scrollingElement) document.scrollingElement.scrollTop = 0
    if (document.documentElement) document.documentElement.scrollTop = 0
    if (document.body) document.body.scrollTop = 0
  }

  function updateSectionBar (app, { activeSlug = '', parentSlug = '' } = {}) {
    app.querySelectorAll('a.glossary-section-box').forEach(function (box) {
      var slug = box.getAttribute('data-glossary-section') || ''
      var isActive = Boolean(activeSlug && slug === activeSlug)
      var isParent = Boolean(!isActive && parentSlug && slug === parentSlug)
      box.classList.toggle('is-active', isActive)
      box.classList.toggle('is-parent-active', isParent)
      if (isActive) box.setAttribute('aria-current', 'page')
      else box.removeAttribute('aria-current')
    })
  }

  function publishRoute ({ url, title, transientNode = null }) {
    var bus = global.UiBus
    if (bus && bus.state && typeof bus.state.set === 'function') {
      bus.state.set('nav.transient', transientNode)
      if (url) bus.state.set('page.url', url)
      if (title) bus.state.set('page.title', title)
    }
    if (bus && bus.events && typeof bus.events.emit === 'function') {
      bus.events.emit('nav:route', {
        url: url,
        title: title,
        transientNode: transientNode,
      })
      return
    }
    if (transientNode && typeof global.siteNavTreeSetTransientNode === 'function') {
      global.siteNavTreeSetTransientNode(transientNode)
    } else {
      if (typeof global.siteNavTreeClearTransientNode === 'function') global.siteNavTreeClearTransientNode()
      if (url && typeof global.siteNavTreeMarkCurrentByPath === 'function') global.siteNavTreeMarkCurrentByPath(url)
    }
  }

  function clearTransientState () {
    var bus = global.UiBus
    if (bus && bus.state && typeof bus.state.set === 'function') {
      bus.state.set('nav.transient', null)
    } else if (typeof global.siteNavTreeClearTransientNode === 'function') {
      global.siteNavTreeClearTransientNode()
    }
  }

  function fetchJson (cache, url) {
    if (cache.has(url)) return Promise.resolve(cache.get(url))
    return fetch(url, { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status)
        return res.json()
      })
      .then(function (data) {
        cache.set(url, data)
        return data
      })
  }

  function renderSectionStage (app, data) {
    var dirAbs = app._glossaryDirAbs
    var items = (data.terms || []).map(function (t) {
      var targetAbs = resolveUrl(t.href, dirAbs)
      var targetHref = toPathOnly(targetAbs)
      var termAttrs = ''
      if (!t.canonical && t.dataFile) {
        var termDataAbs = resolveUrl(t.dataFile, dirAbs)
        termAttrs =
          ' data-glossary-term="' + escapeHtml(t.stem) + '"' +
          ' data-glossary-term-data="' + escapeHtml(toPathOnly(termDataAbs)) + '"' +
          ' data-soft-nav="false"'
      }
      var extra = t.synonyms && t.synonyms.length
        ? ' <span class="glossary-term-synonyms">(' + escapeHtml(t.synonyms.join(', ')) + ')</span>'
        : ''
      var def = t.definition
        ? '<p class="glossary-term-summary">' + escapeHtml(t.definition) + '</p>'
        : ''
      return (
        '<li class="glossary-term-item">' +
        '<div class="glossary-term-heading">' +
        '<a class="glossary-term-link" href="' + escapeHtml(targetHref) + '"' + termAttrs + '>' +
        escapeHtml(t.title) +
        '</a>' +
        extra +
        '</div>' +
        def +
        '</li>'
      )
    }).join('')

    return (
      '<section class="glossary-section-view" data-glossary-section-view="' + escapeHtml(data.slug) + '">' +
      '<h2 class="glossary-section-heading">' + escapeHtml(data.label) + '</h2>' +
      '<ul class="glossary-term-list">' + items + '</ul>' +
      '</section>'
    )
  }

  function renderTermStage (app, data, termAbs) {
    var dirAbs = app._glossaryDirAbs
    var secHref = toPathOnly(resolveUrl(data.section.href, dirAbs))
    var secDataHref = toPathOnly(resolveUrl(data.section.dataFile, dirAbs))
    return (
      '<div class="glossary-term-view" data-glossary-term-view="' + escapeHtml(data.stem) + '">' +
      '<p class="glossary-term-back">' +
      '<a class="glossary-back-link"' +
      ' href="' + escapeHtml(secHref) + '"' +
      ' data-glossary-section="' + escapeHtml(data.section.slug) + '"' +
      ' data-glossary-label="' + escapeHtml(data.section.label) + '"' +
      ' data-glossary-data="' + escapeHtml(secDataHref) + '"' +
      ' data-soft-nav="false">' +
      '&larr; Back to <span class="glossary-back-label">' + escapeHtml(data.section.label) + '</span>' +
      '</a>' +
      '</p>' +
      '<div class="glossary-term-body" data-glossary-term-body>' + (data.html || '') + '</div>' +
      '</div>'
    )
  }

  function openIndex (app, { push = true } = {}) {
    freezeApp(app)
    requestSeq++
    var stage = app.querySelector('[data-glossary-stage]')
    if (!stage) return Promise.resolve()
    stage.removeAttribute('data-glossary-loading')
    stage.innerHTML = '<p class="glossary-prompt">Select a section above to browse terms.</p>'
    updateSectionBar(app, {})
    app.setAttribute('data-glossary-mode', 'index')
    app.setAttribute('data-glossary-section-slug', '')
    app.setAttribute('data-glossary-section-label', '')
    app.setAttribute('data-glossary-section-url', '')
    app.setAttribute('data-glossary-term-stem', '')
    app.setAttribute('data-glossary-term-title', '')
    app.setAttribute('data-glossary-term-url', '')

    var baseAbs = app._glossaryBaseAbs
    var titleText = app.getAttribute('data-glossary-title') || 'Glossary'
    setArticleHeading(titleText)
    var nextTitle = setPageTitle(titleText)
    syncBreadcrumbs(app, 'index', {})
    rebuildPageToc()
    if (push && global.history && typeof global.history.pushState === 'function') {
      global.history.pushState({ glossary: true, mode: 'index' }, '', toPathOnly(baseAbs))
    }
    publishRoute({ url: baseAbs, title: nextTitle, transientNode: null })
    return Promise.resolve()
  }

  function findSectionBox (app, slug) {
    var boxes = app.querySelectorAll('a.glossary-section-box')
    for (var i = 0; i < boxes.length; i++) {
      if ((boxes[i].getAttribute('data-glossary-section') || '') === slug) return boxes[i]
    }
    return null
  }

  function openSection (app, slug, { push = true, dataUrl = '', sectionUrl = '' } = {}) {
    freezeApp(app)
    var box = findSectionBox(app, slug)
    var dirAbs = app._glossaryDirAbs
    var dataAbs = dataUrl
      ? resolveUrl(dataUrl, global.location.href)
      : (box && box.getAttribute('data-glossary-data')
        ? resolveUrl(box.getAttribute('data-glossary-data'), global.location.href)
        : resolveUrl('_data/sections/' + encodeURIComponent(slug) + '.json', dirAbs))
    var targetAbs = sectionUrl
      ? resolveUrl(sectionUrl, global.location.href)
      : (box && box.getAttribute('href') ? resolveUrl(box.getAttribute('href'), global.location.href) : '')

    var seq = ++requestSeq
    var stage = app.querySelector('[data-glossary-stage]')
    if (stage) stage.setAttribute('data-glossary-loading', 'true')

    return fetchJson(sectionCache, dataAbs)
      .then(function (data) {
        if (seq !== requestSeq) return null
        var secAbs = targetAbs || resolveUrl(data.href, dirAbs)
        if (stage) {
          stage.removeAttribute('data-glossary-loading')
          stage.innerHTML = renderSectionStage(app, data)
        }
        updateSectionBar(app, { activeSlug: data.slug })
        app.setAttribute('data-glossary-mode', 'section')
        app.setAttribute('data-glossary-section-slug', data.slug)
        app.setAttribute('data-glossary-section-label', data.label)
        app.setAttribute('data-glossary-section-url', toPathOnly(secAbs))
        app.setAttribute('data-glossary-term-stem', '')
        app.setAttribute('data-glossary-term-title', '')
        app.setAttribute('data-glossary-term-url', '')

        var titleText = app.getAttribute('data-glossary-title') || 'Glossary'
        setArticleHeading(titleText)
        var nextTitle = setPageTitle(data.label)
        syncBreadcrumbs(app, 'section', { sectionLabel: data.label, sectionUrl: secAbs })
        rebuildPageToc()
        if (push && global.history && typeof global.history.pushState === 'function') {
          global.history.pushState({ glossary: true, mode: 'section', slug: data.slug }, '', toPathOnly(secAbs))
        }
        publishRoute({ url: secAbs, title: nextTitle, transientNode: null })
        return data
      })
      .catch(function () {
        if (stage) stage.removeAttribute('data-glossary-loading')
        if (targetAbs && global.location && typeof global.location.assign === 'function') {
          global.location.assign(targetAbs)
        }
        return null
      })
  }

  function openTerm (app, dataUrl, termUrl, { push = true } = {}) {
    freezeApp(app)
    var dirAbs = app._glossaryDirAbs
    var dataAbs = resolveUrl(dataUrl, global.location.href)
    var fallbackTermAbs = termUrl ? resolveUrl(termUrl, global.location.href) : ''
    var seq = ++requestSeq
    var stage = app.querySelector('[data-glossary-stage]')
    if (stage) stage.setAttribute('data-glossary-loading', 'true')

    return fetchJson(termCache, dataAbs)
      .then(function (data) {
        if (seq !== requestSeq) return null
        var termAbs = resolveUrl(data.href, dirAbs) || fallbackTermAbs
        var secAbs = resolveUrl(data.section.href, dirAbs)
        if (stage) {
          stage.removeAttribute('data-glossary-loading')
          stage.innerHTML = renderTermStage(app, data, termAbs)
          var bodyEl = stage.querySelector('[data-glossary-term-body]')
          absolutizeFragment(bodyEl, termAbs)
        }
        updateSectionBar(app, { parentSlug: data.section.slug })
        app.setAttribute('data-glossary-mode', 'term')
        app.setAttribute('data-glossary-section-slug', data.section.slug)
        app.setAttribute('data-glossary-section-label', data.section.label)
        app.setAttribute('data-glossary-section-url', toPathOnly(secAbs))
        app.setAttribute('data-glossary-term-stem', data.stem)
        app.setAttribute('data-glossary-term-title', data.title)
        app.setAttribute('data-glossary-term-url', toPathOnly(termAbs))

        setArticleHeading(data.title)
        var nextTitle = setPageTitle(data.title)
        syncBreadcrumbs(app, 'term', {
          sectionLabel: data.section.label,
          sectionUrl: secAbs,
          termTitle: data.title,
        })
        rebuildPageToc()
        scrollArticleToTop()
        if (push && global.history && typeof global.history.pushState === 'function') {
          global.history.pushState(
            { glossary: true, mode: 'term', stem: data.stem, slug: data.section.slug },
            '',
            toPathOnly(termAbs)
          )
        }
        var transientNode = {
          parentUrl: toPathOnly(secAbs),
          url: toPathOnly(termAbs),
          label: data.title,
        }
        publishRoute({ url: termAbs, title: nextTitle, transientNode: transientNode })
        return data
      })
      .catch(function () {
        if (stage) stage.removeAttribute('data-glossary-loading')
        if (fallbackTermAbs && global.location && typeof global.location.assign === 'function') {
          global.location.assign(fallbackTermAbs)
        }
        return null
      })
  }

  function registerWebMcp (app) {
    if (webMcpRegistered) return
    var mc = global.navigator && global.navigator.modelContext
    if (!mc && typeof document !== 'undefined') mc = document.modelContext
    if (!mc || typeof mc.registerTool !== 'function') return
    webMcpRegistered = true

    mc.registerTool({
      name: 'list_glossary_sections',
      description: 'List active glossary sections available on the current Glossary view.',
      inputSchema: { type: 'object', properties: {} },
      execute: function () {
        var live = currentApp()
        if (!live) return JSON.stringify({ mounted: false, sections: [] })
        var sections = [].map.call(live.querySelectorAll('a.glossary-section-box'), function (a) {
          return {
            slug: a.getAttribute('data-glossary-section') || '',
            label: a.getAttribute('data-glossary-label') || a.textContent.trim(),
            count: Number(a.getAttribute('data-glossary-count') || 0),
          }
        })
        return JSON.stringify({ mounted: true, sections: sections })
      },
    })

    mc.registerTool({
      name: 'open_glossary_section',
      description: 'Load and display a glossary section in place by section slug (for example "e" or "num").',
      inputSchema: {
        type: 'object',
        required: ['slug'],
        properties: { slug: { type: 'string' } },
      },
      execute: function (args) {
        var live = currentApp()
        if (!live || !args || !args.slug) return Promise.resolve(JSON.stringify({ ok: false }))
        return openSection(live, String(args.slug).toLowerCase(), { push: true }).then(function (data) {
          return JSON.stringify({
            ok: Boolean(data),
            slug: data ? data.slug : '',
            terms: data ? data.terms.map(function (t) { return { stem: t.stem, title: t.title } }) : [],
          })
        })
      },
    })

    mc.registerTool({
      name: 'open_glossary_term',
      description: 'Expand and display a glossary term in place by term stem.',
      inputSchema: {
        type: 'object',
        required: ['stem'],
        properties: { stem: { type: 'string' } },
      },
      execute: function (args) {
        var live = currentApp()
        if (!live || !args || !args.stem) return Promise.resolve(JSON.stringify({ ok: false }))
        freezeApp(live)
        var stem = String(args.stem)
        var dataUrl = resolveUrl('_data/terms/' + encodeURIComponent(stem) + '.json', live._glossaryDirAbs)
        return openTerm(live, dataUrl, '', { push: true }).then(function (data) {
          return JSON.stringify({
            ok: Boolean(data),
            stem: data ? data.stem : '',
            title: data ? data.title : '',
          })
        })
      },
    })
  }

  function mountCurrentPage () {
    var app = currentApp()
    if (!app) {
      clearTransientState()
      return
    }
    freezeApp(app)
    registerWebMcp(app)
    var mode = app.getAttribute('data-glossary-mode') || 'index'
    if (mode === 'term') {
      var secUrl = app.getAttribute('data-glossary-section-url')
      var termUrl = app.getAttribute('data-glossary-term-url') || toPathOnly(global.location.href)
      var termTitle = app.getAttribute('data-glossary-term-title') || ''
      if (secUrl && termUrl && termTitle) {
        publishRoute({
          url: resolveUrl(termUrl, global.location.href),
          title: document.title,
          transientNode: {
            parentUrl: secUrl,
            url: termUrl,
            label: termTitle,
          },
        })
      }
    } else {
      clearTransientState()
    }
  }

  function handlePopstateClaim (claim) {
    var app = currentApp()
    if (!app || !claim || !claim.url) return
    freezeApp(app)
    var destPath = normalizePath(claim.url)
    var basePath = normalizePath(app._glossaryBaseAbs)
    var dirPath = normalizePath(app._glossaryDirAbs)

    if (destPath === basePath) {
      claim.handled = true
      openIndex(app, { push: false })
      return
    }

    var boxes = app.querySelectorAll('a.glossary-section-box')
    for (var i = 0; i < boxes.length; i++) {
      var box = boxes[i]
      if (normalizePath(resolveUrl(box.getAttribute('href'), global.location.href)) === destPath) {
        claim.handled = true
        openSection(app, box.getAttribute('data-glossary-section') || '', {
          push: false,
          dataUrl: box.getAttribute('data-glossary-data') || '',
          sectionUrl: box.getAttribute('href') || '',
        })
        return
      }
    }

    if (
      destPath.indexOf(dirPath) === 0 &&
      destPath.length > dirPath.length &&
      destPath.indexOf(dirPath + 'letters/') !== 0 &&
      destPath.indexOf(dirPath + '_data/') !== 0
    ) {
      var rest = destPath.slice(dirPath.length).replace(/\/+$/, '').replace(/\.html$/i, '')
      if (rest && rest.indexOf('/') < 0) {
        claim.handled = true
        var dataUrl = resolveUrl('_data/terms/' + encodeURIComponent(rest) + '.json', app._glossaryDirAbs)
        openTerm(app, dataUrl, claim.url, { push: false })
      }
    }
  }

  function bindBus () {
    if (busBound) return true
    var bus = global.UiBus
    if (!bus || !bus.events || typeof bus.events.on !== 'function') return false
    busBound = true
    bus.events.on('nav:loaded', mountCurrentPage)
    bus.events.on('nav:popstate', handlePopstateClaim)
    return true
  }

  function onDocumentClick (ev) {
    if (!ev || !ev.target || !ev.target.closest || hasModifier(ev)) return
    var app = currentApp()
    if (!app || !app.contains(ev.target)) return

    var secLink = ev.target.closest('a[data-glossary-section]')
    if (secLink && app.contains(secLink)) {
      ev.preventDefault()
      openSection(app, secLink.getAttribute('data-glossary-section') || '', {
        push: true,
        dataUrl: secLink.getAttribute('data-glossary-data') || '',
        sectionUrl: secLink.getAttribute('href') || '',
      })
      return
    }

    var termLink = ev.target.closest('a[data-glossary-term]')
    if (termLink && app.contains(termLink)) {
      var termData = termLink.getAttribute('data-glossary-term-data')
      if (!termData) return
      ev.preventDefault()
      openTerm(app, termData, termLink.getAttribute('href') || '', { push: true })
    }
  }

  function onNavRailClick (ev) {
    if (!ev || !ev.target || !ev.target.closest || hasModifier(ev)) return
    var app = currentApp()
    if (!app) return
    var link = ev.target.closest('.nav-container [data-panel=menu] a.nav-link')
    if (!link) return
    var href = link.getAttribute('href')
    if (!href) return
    freezeApp(app)
    var destPath = normalizePath(resolveUrl(href, global.location.href))
    if (destPath === normalizePath(app._glossaryBaseAbs)) {
      ev.preventDefault()
      openIndex(app, { push: true })
      return
    }
    var boxes = app.querySelectorAll('a.glossary-section-box')
    for (var i = 0; i < boxes.length; i++) {
      var box = boxes[i]
      if (normalizePath(resolveUrl(box.getAttribute('href'), global.location.href)) === destPath) {
        ev.preventDefault()
        openSection(app, box.getAttribute('data-glossary-section') || '', {
          push: true,
          dataUrl: box.getAttribute('data-glossary-data') || '',
          sectionUrl: box.getAttribute('href') || '',
        })
        return
      }
    }
  }

  document.addEventListener('click', onDocumentClick)
  if (typeof global.addEventListener === 'function') {
    global.addEventListener('click', onNavRailClick, true)
  }

  bindBus()
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      bindBus()
      mountCurrentPage()
    })
  } else {
    mountCurrentPage()
  }

  if (global.SoftNav && typeof global.SoftNav.on === 'function') {
    global.SoftNav.on('loaded', mountCurrentPage)
  } else {
    document.addEventListener('soft-nav:loaded', mountCurrentPage)
  }

  global.AntoraGlossary = {
    mount: mountCurrentPage,
    openIndex: function (opts) {
      var app = currentApp()
      return app ? openIndex(app, opts) : Promise.resolve()
    },
    openSection: function (slug, opts) {
      var app = currentApp()
      return app ? openSection(app, slug, opts) : Promise.resolve(null)
    },
    openTerm: function (dataUrl, termUrl, opts) {
      var app = currentApp()
      return app ? openTerm(app, dataUrl, termUrl, opts) : Promise.resolve(null)
    },
  }
})(typeof window !== 'undefined' ? window : globalThis)
