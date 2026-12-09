'use strict'

function normalizeNavUrl (url) {
  if (url == null || url === '') return ''
  let u = String(url).split(/[?#]/)[0]
  u = u.replace(/\/index\.html$/i, '/')
  if (u.length > 1) u = u.replace(/\/+$/, '/') || '/'
  return u
}

function isOverviewLabel (text) {
  const t = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ')
  return t === 'overview' || t === 'home'
}

function buildSectionItems (ctx) {
  return ctx.sections.map((s) => ({
    content: s.label,
    url: s.url,
    urlType: 'internal',
  }))
}

function findGlossaryContext (item, glossaryByUrl) {
  if (!item) return null
  if (item.url) {
    return glossaryByUrl.get(normalizeNavUrl(item.url)) || null
  }
  if (!Array.isArray(item.items)) return null
  for (const child of item.items) {
    if (child && child.url && isOverviewLabel(child.content)) {
      const hit = glossaryByUrl.get(normalizeNavUrl(child.url))
      if (hit) return hit
    }
  }
  return null
}

function transformItems (items, contexts) {
  if (!Array.isArray(items)) return items
  const { glossaryByUrl, termUrls, sectionUrls } = contexts
  const out = []

  for (const item of items) {
    if (!item) continue
    const normUrl = normalizeNavUrl(item.url)
    if (normUrl && termUrls.has(normUrl)) continue

    const ctx = findGlossaryContext(item, glossaryByUrl)
    const nested = Array.isArray(item.items) && item.items.length
      ? transformItems(item.items, contexts)
      : undefined

    if (ctx) {
      const ctxNorm = normalizeNavUrl(ctx.glossaryUrl)
      const ctxSectionSet = new Set(ctx.sections.map((s) => normalizeNavUrl(s.url)))
      const extras = (nested || []).filter((child) => {
        const cn = normalizeNavUrl(child && child.url)
        if (!cn) return true
        if (isOverviewLabel(child.content) && cn === ctxNorm) return false
        if (ctxSectionSet.has(cn) || sectionUrls.has(cn)) return false
        if (termUrls.has(cn)) return false
        return true
      })
      out.push({
        ...item,
        url: ctx.glossaryUrl,
        urlType: item.urlType || 'internal',
        items: buildSectionItems(ctx).concat(extras),
      })
      continue
    }

    if (nested) out.push({ ...item, items: nested })
    else out.push(item)
  }

  return out
}

/**
 * Strip individual glossary term items from navigation trees and attach only
 * active starting sections under the component's Glossary node.
 */
function transformGlossaryNavigation (trees, contexts) {
  if (!Array.isArray(trees) || !trees.length || !contexts) return trees
  return trees.map((tree) => {
    if (!tree) return tree
    if (Array.isArray(tree.items)) {
      return { ...tree, items: transformItems(tree.items, contexts) }
    }
    return tree
  })
}

module.exports = {
  normalizeNavUrl,
  transformGlossaryNavigation,
}
