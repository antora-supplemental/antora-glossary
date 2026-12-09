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

function escapeRe (s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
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

function splitLeadParagraph (html) {
  const raw = String(html == null ? '' : html).trim()
  if (!raw) return { leadInnerHtml: '', restHtml: '' }
  const blockMatch = /^<div\b[^>]*\bclass="paragraph(?:\s+[^"]*)?"[^>]*>\s*<p(?:\s+[^>]*)?>([\s\S]*?)<\/p>\s*<\/div>/i.exec(raw)
  if (blockMatch) {
    return {
      leadInnerHtml: blockMatch[1].trim(),
      restHtml: raw.slice(blockMatch[0].length).trim(),
    }
  }
  const bareMatch = /^<p(?:\s+[^>]*)?>([\s\S]*?)<\/p>/i.exec(raw)
  if (bareMatch) {
    return {
      leadInnerHtml: bareMatch[1].trim(),
      restHtml: raw.slice(bareMatch[0].length).trim(),
    }
  }
  return { leadInnerHtml: '', restHtml: raw }
}

function rebaseHtmlUrls (html, fromUrl, toUrl) {
  const raw = String(html == null ? '' : html)
  if (!raw || !fromUrl || !toUrl || fromUrl === toUrl) return raw
  const fromDir = fromUrl.endsWith('/') ? fromUrl : fromUrl.slice(0, fromUrl.lastIndexOf('/') + 1)
  return raw.replace(/\b(href|src)="([^"]*)"/gi, (full, attr, val) => {
    if (
      !val ||
      val.startsWith('#') ||
      val.startsWith('?') ||
      val.startsWith('/') ||
      /^[a-z][a-z0-9+.-]*:/i.test(val)
    ) {
      return full
    }
    try {
      const resolved = new URL(val, 'http://glossary.local' + (fromDir.startsWith('/') ? fromDir : '/' + fromDir))
      const rebased = relativeUrl(toUrl, resolved.pathname) + resolved.search + resolved.hash
      return attr + '="' + escapeHtml(rebased) + '"'
    } catch (_) {
      return full
    }
  })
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

function renderTermItemHtml ({ pageUrl, term, expanded = false }) {
  const targetUrl = term.canonicalUrl || term.url
  const href = relativeUrl(pageUrl, targetUrl)
  const isLocalTerm = !term.canonicalUrl
  const detailsRaw = term.detailsHtml || ''
  const hasDetails = Boolean(term.hasDetails != null ? term.hasDetails : detailsRaw.trim())
  const isExpanded = Boolean(expanded && isLocalTerm)

  const termAttrs = isLocalTerm
    ? ' data-glossary-term="' + escapeHtml(term.stem) + '"' +
      ' data-glossary-term-data="' + escapeHtml(relativeUrl(pageUrl, term.dataUrl)) + '"' +
      ' data-glossary-has-details="' + (hasDetails ? 'true' : 'false') + '"' +
      ' data-soft-nav="false"' +
      ' aria-expanded="' + (isExpanded ? 'true' : 'false') + '"'
    : ''
  const extra = term.synonyms && term.synonyms.length
    ? ' <span class="glossary-term-synonyms">(' + escapeHtml(term.synonyms.join(', ')) + ')</span>'
    : ''

  let summaryInner = ''
  if (term.leadInnerHtml) {
    summaryInner = rebaseHtmlUrls(term.leadInnerHtml, term.url, pageUrl)
  } else if (term.definition) {
    summaryInner = escapeHtml(term.definition)
  }
  const def = summaryInner
    ? '<p class="glossary-term-summary">' + summaryInner + '</p>'
    : ''

  let detailsHtml = ''
  if (isLocalTerm) {
    if (isExpanded && hasDetails) {
      detailsHtml =
        '<div class="glossary-term-details" data-glossary-term-details="' + escapeHtml(term.stem) + '">' +
        rebaseHtmlUrls(detailsRaw, term.url, pageUrl) +
        '</div>'
    } else {
      detailsHtml =
        '<div class="glossary-term-details" data-glossary-term-details="' + escapeHtml(term.stem) + '" hidden></div>'
    }
  }

  return (
    '<li class="glossary-term-item' + (isExpanded ? ' is-expanded' : '') + '"' +
    ' data-glossary-term-item="' + escapeHtml(term.stem) + '">' +
    '<div class="glossary-term-heading">' +
    '<a class="glossary-term-link" href="' + escapeHtml(href) + '"' + termAttrs + '>' +
    escapeHtml(term.title) +
    '</a>' +
    extra +
    '</div>' +
    def +
    detailsHtml +
    '</li>'
  )
}

function renderSectionStageHtml ({ pageUrl, section, expandedTerm = null, singleTermOnly = false }) {
  const listTerms = singleTermOnly && expandedTerm
    ? [expandedTerm]
    : section.terms
  const items = listTerms.map((term) => renderTermItemHtml({
    pageUrl,
    term,
    expanded: Boolean(expandedTerm && expandedTerm.stem === term.stem),
  })).join('')

  let headerHtml
  if (singleTermOnly && section.url) {
    const secHref = relativeUrl(pageUrl, section.url)
    const secDataHref = relativeUrl(pageUrl, section.dataUrl)
    headerHtml =
      '<div class="glossary-section-header">' +
      '<h2 class="glossary-section-heading">' + escapeHtml(section.label) + '</h2>' +
      '<a class="glossary-all-section-link"' +
      ' href="' + escapeHtml(secHref) + '"' +
      ' data-glossary-section="' + escapeHtml(section.slug) + '"' +
      ' data-glossary-label="' + escapeHtml(section.label) + '"' +
      ' data-glossary-data="' + escapeHtml(secDataHref) + '"' +
      ' data-soft-nav="false">' +
      'All ' + escapeHtml(section.label) + ' terms' +
      '</a>' +
      '</div>'
  } else {
    headerHtml = '<h2 class="glossary-section-heading">' + escapeHtml(section.label) + '</h2>'
  }

  return (
    '<section class="glossary-section-view' + (singleTermOnly ? ' glossary-section-view--single' : '') + '"' +
    ' data-glossary-section-view="' + escapeHtml(section.slug) + '">' +
    headerHtml +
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
  let enrichedTerm = term
  if (term && term.leadInnerHtml == null && term.detailsHtml == null && bodyHtml) {
    const split = splitLeadParagraph(bodyHtml)
    enrichedTerm = {
      ...term,
      leadInnerHtml: split.leadInnerHtml,
      detailsHtml: split.restHtml,
      hasDetails: Boolean(split.restHtml.trim()),
    }
  }
  const stageHtml = renderSectionStageHtml({
    pageUrl,
    section,
    expandedTerm: enrichedTerm,
    singleTermOnly: true,
  })
  return renderAppShell({
    mode: 'term',
    pageUrl,
    glossaryUrl,
    dataBaseUrl,
    sections,
    activeSection: section,
    activeTerm: enrichedTerm,
    stageHtml,
  })
}

function buildSectionJson ({ glossaryUrl, section }) {
  const base = glossaryDirUrl(glossaryUrl)
  return {
    slug: section.slug,
    label: section.label,
    href: relativeUrl(base, section.url),
    terms: section.terms.map((t) => {
      const summaryHtml = t.leadInnerHtml
        ? rebaseHtmlUrls(t.leadInnerHtml, t.url, base)
        : ''
      const hasDetails = Boolean(t.hasDetails != null ? t.hasDetails : (t.detailsHtml && t.detailsHtml.trim()))
      return {
        stem: t.stem,
        title: t.title,
        synonyms: t.synonyms || [],
        definition: t.definition || '',
        summaryHtml,
        hasDetails,
        href: relativeUrl(base, t.canonicalUrl || t.url),
        canonical: Boolean(t.canonicalUrl),
        dataFile: t.canonicalUrl ? null : '_data/terms/' + encodeURIComponent(t.stem) + '.json',
      }
    }),
  }
}

function buildTermJson ({ glossaryUrl, section, term, bodyHtml }) {
  const base = glossaryDirUrl(glossaryUrl)
  const summaryHtml = term.leadInnerHtml
    ? rebaseHtmlUrls(term.leadInnerHtml, term.url, base)
    : ''
  const rawDetails = term.detailsHtml != null ? term.detailsHtml : splitLeadParagraph(bodyHtml || '').restHtml
  const detailsHtml = rawDetails ? rebaseHtmlUrls(rawDetails, term.url, base) : ''
  const rawFull = bodyHtml || term.fullBodyHtml || ''
  const html = rawFull ? rebaseHtmlUrls(rawFull, term.url, base) : ''
  return {
    stem: term.stem,
    title: term.title,
    synonyms: term.synonyms || [],
    description: term.definition || '',
    summaryHtml,
    detailsHtml,
    hasDetails: Boolean(detailsHtml.trim()),
    href: relativeUrl(base, term.url),
    section: {
      slug: section.slug,
      label: section.label,
      href: relativeUrl(base, section.url),
      dataFile: '_data/sections/' + encodeURIComponent(section.slug) + '.json',
    },
    html,
  }
}

function normalizeTermHeading (html) {
  if (!html) return html
  return html.replace(
    /(<h1\b[^>]*\bclass="[^"]*\bpage\b[^"]*"[^>]*>)([\s\S]*?)(<\/h1>)/i,
    '$1Glossary$3'
  )
}

function injectTermBreadcrumbs (html, { pageUrl, glossaryUrl, section }) {
  if (!html) return html
  let out = normalizeTermHeading(html)
  if (!out.includes('valentus-breadcrumb-trail--current')) return out
  if (out.includes('data-glossary-crumb="1"')) return out
  const glossaryHref = relativeUrl(pageUrl, glossaryUrl)
  const sectionHref = relativeUrl(pageUrl, section.url)
  const navStart = out.indexOf('valentus-breadcrumb-trail')
  const navEnd = navStart >= 0 ? out.indexOf('</nav>', navStart) : -1
  const trailHtml = navStart >= 0 && navEnd > navStart ? out.slice(navStart, navEnd) : out
  const alreadyHasGlossary = new RegExp(
    '<li class="valentus-breadcrumb-trail"[^>]*>\\s*<a[^>]*href="' + escapeRe(escapeHtml(glossaryHref)) + '"'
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
  return out.replace(
    /(<li class="valentus-breadcrumb-trail valentus-breadcrumb-trail--current")/,
    parts.join('') + '$1'
  )
}

module.exports = {
  escapeHtml,
  relativeUrl,
  glossaryDirUrl,
  splitLeadParagraph,
  rebaseHtmlUrls,
  renderSectionBarHtml,
  renderGlossaryIndexHtml,
  renderSectionStageHtml,
  renderSectionPageHtml,
  renderTermPageHtml,
  buildSectionJson,
  buildTermJson,
  normalizeTermHeading,
  injectTermBreadcrumbs,
}
