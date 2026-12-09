'use strict'

const path = require('path')

function escapeHtml (s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function relativeUrl (from, to) {
  if (!from || !to || /^[a-z]+:/i.test(to)) return to
  const fromDir = from.endsWith('/') ? from : from.slice(0, from.lastIndexOf('/') + 1)
  let rel = path.posix.relative(fromDir, to)
  if (to.endsWith('/') && rel && !rel.endsWith('/')) rel += '/'
  return rel || './'
}

function glossaryDirUrl (glossaryUrl) {
  if (!glossaryUrl) return '/'
  if (glossaryUrl.endsWith('/index.html')) return glossaryUrl.slice(0, -'index.html'.length)
  if (glossaryUrl.endsWith('.html')) return glossaryUrl.slice(0, -'.html'.length) + '/'
  return glossaryUrl.endsWith('/') ? glossaryUrl : glossaryUrl + '/'
}

function renderSectionBarHtml ({ pageUrl, sections, activeSlug = '', parentSlug = '' }) {
  const boxes = sections.map((sec) => {
    const isActive = activeSlug && sec.slug === activeSlug
    const isParent = !isActive && parentSlug && sec.slug === parentSlug
    const cls = [
      'glossary-section-box',
      isActive ? 'is-active' : '',
      isParent ? 'is-parent-active' : '',
    ].filter(Boolean).join(' ')
    const href = relativeUrl(pageUrl, sec.url)
    const dataHref = relativeUrl(pageUrl, sec.dataUrl)
    const count = sec.terms.length
    const title = sec.label + ' (' + count + (count === 1 ? ' term)' : ' terms)')
    const currentAttr = isActive ? ' aria-current="page"' : ''
    return (
      '<a class="' + cls + '"' +
      ' href="' + escapeHtml(href) + '"' +
      ' data-glossary-section="' + escapeHtml(sec.slug) + '"' +
      ' data-glossary-label="' + escapeHtml(sec.label) + '"' +
      ' data-glossary-count="' + count + '"' +
      ' data-glossary-data="' + escapeHtml(dataHref) + '"' +
      ' data-soft-nav="false"' +
      currentAttr +
      ' title="' + escapeHtml(title) + '">' +
      '<span class="glossary-section-label">' + escapeHtml(sec.label) + '</span>' +
      '</a>'
    )
  }).join('')
  return '<nav class="glossary-sections" aria-label="Glossary sections">' + boxes + '</nav>'
}

function renderAppShell ({
  mode,
  pageUrl,
  glossaryUrl,
  dataBaseUrl,
  sections,
  activeSection = null,
  activeTerm = null,
  stageHtml,
}) {
  const baseHref = relativeUrl(pageUrl, glossaryUrl)
  const dataBaseHref = relativeUrl(pageUrl, dataBaseUrl)
  const secSlug = activeSection ? activeSection.slug : ''
  const secLabel = activeSection ? activeSection.label : ''
  const secUrl = activeSection ? relativeUrl(pageUrl, activeSection.url) : ''
  const termStem = activeTerm ? activeTerm.stem : ''
  const termTitle = activeTerm ? activeTerm.title : ''
  const termUrl = activeTerm ? relativeUrl(pageUrl, activeTerm.url) : ''

  const bar = renderSectionBarHtml({
    pageUrl,
    sections,
    activeSlug: mode === 'section' && activeSection ? activeSection.slug : '',
    parentSlug: mode === 'term' && activeSection ? activeSection.slug : '',
  })

  return (
    '<div class="glossary-app"' +
    ' data-glossary-app' +
    ' data-glossary-mode="' + escapeHtml(mode) + '"' +
    ' data-glossary-base="' + escapeHtml(baseHref) + '"' +
    ' data-glossary-data-base="' + escapeHtml(dataBaseHref) + '"' +
    ' data-glossary-title="Glossary"' +
    ' data-glossary-section-slug="' + escapeHtml(secSlug) + '"' +
    ' data-glossary-section-label="' + escapeHtml(secLabel) + '"' +
    ' data-glossary-section-url="' + escapeHtml(secUrl) + '"' +
    ' data-glossary-term-stem="' + escapeHtml(termStem) + '"' +
    ' data-glossary-term-title="' + escapeHtml(termTitle) + '"' +
    ' data-glossary-term-url="' + escapeHtml(termUrl) + '">' +
    bar +
    '<div class="glossary-stage" data-glossary-stage aria-live="polite">' +
    stageHtml +
    '</div>' +
    '</div>'
  )
}

function renderGlossaryIndexHtml ({ pageUrl, glossaryUrl, dataBaseUrl, sections }) {
  const stageHtml = '<p class="glossary-prompt">Select a section above to browse terms.</p>'
  return renderAppShell({
    mode: 'index',
    pageUrl,
    glossaryUrl,
    dataBaseUrl,
    sections,
    stageHtml,
  })
}

function renderSectionStageHtml ({ pageUrl, section }) {
  const items = section.terms.map((term) => {
    const targetUrl = term.canonicalUrl || term.url
    const href = relativeUrl(pageUrl, targetUrl)
    const isLocalTerm = !term.canonicalUrl
    const termAttrs = isLocalTerm
      ? ' data-glossary-term="' + escapeHtml(term.stem) + '"' +
        ' data-glossary-term-data="' + escapeHtml(relativeUrl(pageUrl, term.dataUrl)) + '"' +
        ' data-soft-nav="false"'
      : ''
    const extra = term.synonyms && term.synonyms.length
      ? ' <span class="glossary-term-synonyms">(' + escapeHtml(term.synonyms.join(', ')) + ')</span>'
      : ''
    const def = term.definition
      ? '<p class="glossary-term-summary">' + escapeHtml(term.definition) + '</p>'
      : ''
    return (
      '<li class="glossary-term-item">' +
      '<div class="glossary-term-heading">' +
      '<a class="glossary-term-link" href="' + escapeHtml(href) + '"' + termAttrs + '>' +
      escapeHtml(term.title) +
      '</a>' +
      extra +
      '</div>' +
      def +
      '</li>'
    )
  }).join('')

  return (
    '<section class="glossary-section-view" data-glossary-section-view="' + escapeHtml(section.slug) + '">' +
    '<h2 class="glossary-section-heading">' + escapeHtml(section.label) + '</h2>' +
    '<ul class="glossary-term-list">' + items + '</ul>' +
    '</section>'
  )
}

function renderSectionPageHtml ({ pageUrl, glossaryUrl, dataBaseUrl, sections, section }) {
  const stageHtml = renderSectionStageHtml({ pageUrl, section })
  return renderAppShell({
    mode: 'section',
    pageUrl,
    glossaryUrl,
    dataBaseUrl,
    sections,
    activeSection: section,
    stageHtml,
  })
}

function renderTermPageHtml ({ pageUrl, glossaryUrl, dataBaseUrl, sections, section, term, bodyHtml }) {
  const backHref = relativeUrl(pageUrl, section.url)
  const backData = relativeUrl(pageUrl, section.dataUrl)
  const stageHtml = (
    '<div class="glossary-term-view" data-glossary-term-view="' + escapeHtml(term.stem) + '">' +
    '<p class="glossary-term-back">' +
    '<a class="glossary-back-link"' +
    ' href="' + escapeHtml(backHref) + '"' +
    ' data-glossary-section="' + escapeHtml(section.slug) + '"' +
    ' data-glossary-label="' + escapeHtml(section.label) + '"' +
    ' data-glossary-data="' + escapeHtml(backData) + '"' +
    ' data-soft-nav="false">' +
    '&larr; Back to <span class="glossary-back-label">' + escapeHtml(section.label) + '</span>' +
    '</a>' +
    '</p>' +
    '<div class="glossary-term-body" data-glossary-term-body>' + bodyHtml + '</div>' +
    '</div>'
  )
  return renderAppShell({
    mode: 'term',
    pageUrl,
    glossaryUrl,
    dataBaseUrl,
    sections,
    activeSection: section,
    activeTerm: term,
    stageHtml,
  })
}

function buildSectionJson ({ glossaryUrl, section }) {
  const base = glossaryDirUrl(glossaryUrl)
  return {
    slug: section.slug,
    label: section.label,
    href: relativeUrl(base, section.url),
    terms: section.terms.map((t) => ({
      stem: t.stem,
      title: t.title,
      synonyms: t.synonyms || [],
      definition: t.definition || '',
      href: relativeUrl(base, t.canonicalUrl || t.url),
      canonical: Boolean(t.canonicalUrl),
      dataFile: t.canonicalUrl ? null : '_data/terms/' + encodeURIComponent(t.stem) + '.json',
    })),
  }
}

function buildTermJson ({ glossaryUrl, section, term, bodyHtml }) {
  const base = glossaryDirUrl(glossaryUrl)
  return {
    stem: term.stem,
    title: term.title,
    description: term.definition || '',
    href: relativeUrl(base, term.url),
    section: {
      slug: section.slug,
      label: section.label,
      href: relativeUrl(base, section.url),
      dataFile: '_data/sections/' + encodeURIComponent(section.slug) + '.json',
    },
    html: bodyHtml,
  }
}

function injectTermBreadcrumbs (html, { pageUrl, glossaryUrl, section }) {
  if (!html || !html.includes('valentus-breadcrumb-trail--current')) return html
  if (html.includes('data-glossary-crumb="1"')) return html
  const glossaryHref = relativeUrl(pageUrl, glossaryUrl)
  const sectionHref = relativeUrl(pageUrl, section.url)
  const navStart = html.indexOf('valentus-breadcrumb-trail')
  const navEnd = navStart >= 0 ? html.indexOf('</nav>', navStart) : -1
  const trailHtml = navStart >= 0 && navEnd > navStart ? html.slice(navStart, navEnd) : html
  const alreadyHasGlossary = new RegExp(
    '<li class="valentus-breadcrumb-trail"[^>]*>\\s*<a[^>]*href="' + escapeHtml(glossaryHref).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"'
  ).test(trailHtml)
  const parts = []
  if (!alreadyHasGlossary) {
    parts.push(
      '<li class="valentus-breadcrumb-trail" data-glossary-crumb="1">' +
      '<a class="valentus-breadcrumb-trail-link" href="' + escapeHtml(glossaryHref) + '">Glossary</a>' +
      '</li>' +
      '<li class="valentus-breadcrumb-sep" aria-hidden="true" data-glossary-crumb="1">/</li>'
    )
  }
  parts.push(
    '<li class="valentus-breadcrumb-trail" data-glossary-crumb="1">' +
    '<a class="valentus-breadcrumb-trail-link" href="' + escapeHtml(sectionHref) + '">' + escapeHtml(section.label) + '</a>' +
    '</li>' +
    '<li class="valentus-breadcrumb-sep" aria-hidden="true" data-glossary-crumb="1">/</li>'
  )
  return html.replace(
    /(<li class="valentus-breadcrumb-trail valentus-breadcrumb-trail--current")/,
    parts.join('') + '$1'
  )
}

module.exports = {
  escapeHtml,
  relativeUrl,
  glossaryDirUrl,
  renderSectionBarHtml,
  renderGlossaryIndexHtml,
  renderSectionStageHtml,
  renderSectionPageHtml,
  renderTermPageHtml,
  buildSectionJson,
  buildTermJson,
  injectTermBreadcrumbs,
}
