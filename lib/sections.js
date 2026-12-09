'use strict'

/**
 * Classify a glossary term's leading character into an ordered section bucket.
 *
 * Intuitive section order:
 *   0. Numbers (single combined `0–9` section, slug `num`)
 *   1. Basic Latin A–Z (`A`..`Z`, slug `a`..`z`)
 *   2. Extended Latin characters (`Æ`, `É`, `Ø`, etc., slug `u-<hex>`)
 *   3. Greek letters (`Α`..`Ω`, slug `u-<hex>`)
 *   4. Other Unicode letters (Cyrillic, etc., slug `u-<hex>`)
 *   5. Symbols and punctuation (`@`, `$`, etc., slug `sym-<hex>`)
 */
function classifySection (title) {
  const trimmed = String(title || '').trim()
  if (!trimmed) {
    return { label: '#', slug: 'sym-0023', tier: 5, sortKey: '#', codePoint: 0x23 }
  }
  const cp = trimmed.codePointAt(0)
  const first = String.fromCodePoint(cp)

  if (/^\p{Nd}$/u.test(first)) {
    return { label: '0\u20139', slug: 'num', tier: 0, sortKey: '0', codePoint: 0 }
  }
  if (/^[A-Za-z]$/.test(first)) {
    const upper = first.toUpperCase()
    return { label: upper, slug: first.toLowerCase(), tier: 1, sortKey: upper, codePoint: upper.codePointAt(0) }
  }
  if (/^\p{Script=Latin}$/u.test(first)) {
    const upper = first.toLocaleUpperCase('en')
    const ucp = upper.codePointAt(0)
    return {
      label: upper,
      slug: 'u-' + ucp.toString(16).padStart(4, '0'),
      tier: 2,
      sortKey: upper,
      codePoint: ucp,
    }
  }
  if (/^\p{Script=Greek}$/u.test(first)) {
    const upper = first.toLocaleUpperCase('en')
    const ucp = upper.codePointAt(0)
    return {
      label: upper,
      slug: 'u-' + ucp.toString(16).padStart(4, '0'),
      tier: 3,
      sortKey: upper,
      codePoint: ucp,
    }
  }
  if (/^\p{L}$/u.test(first)) {
    const upper = first.toLocaleUpperCase('en')
    const ucp = upper.codePointAt(0)
    return {
      label: upper,
      slug: 'u-' + ucp.toString(16).padStart(4, '0'),
      tier: 4,
      sortKey: upper,
      codePoint: ucp,
    }
  }
  return {
    label: first,
    slug: 'sym-' + cp.toString(16).padStart(4, '0'),
    tier: 5,
    sortKey: first,
    codePoint: cp,
  }
}

function compareSections (a, b) {
  if (a.tier !== b.tier) return a.tier - b.tier
  if (a.tier === 2) {
    return a.label.localeCompare(b.label, 'en') || (a.codePoint - b.codePoint)
  }
  return a.codePoint - b.codePoint
}

function groupTermsBySection (terms) {
  const map = new Map()
  for (const term of terms || []) {
    const sec = classifySection(term.title)
    if (!map.has(sec.slug)) {
      map.set(sec.slug, { ...sec, terms: [] })
    }
    map.get(sec.slug).terms.push(term)
  }
  return [...map.values()].sort(compareSections)
}

module.exports = {
  classifySection,
  compareSections,
  groupTermsBySection,
}
