/**
 * Spacing faults a person would notice, found by geometry. Runs in the page, so
 * it is self-contained: no imports, no outer variables.
 *
 *   edge      text closer than 8px to the side of the box drawn around it
 *   collide   two pieces of text painted over each other
 *   cut       words cut off by their own box with nothing to say so
 *   uneven    three or more boxes in a line whose gaps differ
 *   heading   a heading nearer to the section before it than to its own
 *   cramped   two boxes, or two things to press, almost touching but not joined
 */
export function readSpacing(rootSelector = 'main') {
  const root = document.querySelector(rootSelector) ?? document.body
  const out = []
  const name = (el) => {
    const c = typeof el.className === 'string' ? el.className.split(/\s+/).filter(Boolean).slice(0, 2).join('.') : ''
    return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : c ? '.' + c : ''}`
  }
  const say = (el) => (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
  const add = (kind, el, detail) => {
    const at = name(el)
    const same = out.find((o) => o.kind === kind && o.at === at)
    if (same) same.n++
    else out.push({ kind, at, detail, text: say(el), n: 1 })
  }
  const shown = (el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  const style = new Map()
  const css = (el) => style.get(el) ?? (style.set(el, getComputedStyle(el)), style.get(el))
  const alpha = (c) => { const v = (c.match(/[\d.]+/g) ?? []).map(Number); return v.length === 4 ? v[3] : v.length === 3 ? 1 : 0 }
  const drawn = (el) => {
    const s = css(el)
    const sides = ['Left', 'Right'].every((k) => parseFloat(s[`border${k}Width`]) > 0 && s[`border${k}Style`] !== 'none' && alpha(s[`border${k}Color`]) > 0.05)
    if (sides) return true
    if (alpha(s.backgroundColor) < 0.05) return false
    for (let p = el.parentElement; p; p = p.parentElement) {
      const b = css(p).backgroundColor
      if (alpha(b) >= 0.05) return b !== s.backgroundColor
    }
    return false
  }

  // Every line of text, with the box that is drawn around it.
  const lines = [], walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode, el = node.parentElement
    if (!node.data.trim() || !el || el.closest('svg,script,style,[aria-hidden=true],.sr-only') || !shown(el)) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    for (const r of range.getClientRects()) if (r.width > 3 && r.height > 3) lines.push({ el, r })
  }
  const clipped = (el, r) => {
    for (let p = el.parentElement; p && p !== root.parentElement; p = p.parentElement) {
      if (!/hidden|auto|scroll|clip/.test(css(p).overflow + css(p).overflowX)) continue
      const b = p.getBoundingClientRect()
      if (r.right <= b.left + 1 || r.left >= b.right - 1 || r.bottom <= b.top + 1 || r.top >= b.bottom - 1) return true
    }
    return false
  }
  const live = lines.filter(({ el, r }) => !clipped(el, r))

  for (const { el, r } of live) {
    let box = el
    while (box && box !== root && !drawn(box)) box = box.parentElement
    if (!box || box === root || /^(TD|TH|TR|MARK|CODE|KBD)$/.test(box.tagName) || css(box).display === 'inline') continue
    const b = box.getBoundingClientRect()
    if (b.width < 24) continue
    const need = b.height <= 40 ? 5 : b.width < 160 ? 6 : 8
    const left = r.left - b.left, right = b.right - r.right
    // A centred or cut-off line can reach the right side on purpose; hugging the left cannot.
    if (left >= -1 && left < need) add('edge', el, `${left.toFixed(0)}px from the left of ${name(box)}`)
    else if (right >= -1 && right < Math.min(need, 5) && css(el).textOverflow !== 'ellipsis') add('edge', el, `${right.toFixed(0)}px from the right of ${name(box)}`)
    else if (b.height > 40 && r.top - b.top >= -1 && r.top - b.top < 4) add('edge', el, `${(r.top - b.top).toFixed(0)}px from the top of ${name(box)}`)
  }

  const layer = (el) => { for (let p = el; p && p !== root; p = p.parentElement) if (/fixed|sticky|absolute/.test(css(p).position)) return p; return null }
  const sorted = [...live].sort((a, b) => a.r.top - b.r.top)
  for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length && sorted[j].r.top < sorted[i].r.bottom - 3; j++) {
    const a = sorted[i], b = sorted[j]
    if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el) || layer(a.el) !== layer(b.el)) continue
    const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top)
    if (x > 3 && y > 5) add('collide', a.el, `over "${say(b.el)}"`)
  }

  const pressable = 'button,a[href],input:not([type=hidden]),select,textarea,[role=button],[role=tab]'
  for (const el of root.querySelectorAll('*')) {
    if (el.closest('svg') || !shown(el)) continue
    const s = css(el)
    if (/hidden|clip/.test(s.overflowX) && s.textOverflow !== 'ellipsis' && el.clientWidth > 8 && el.scrollWidth > el.clientWidth + 2 &&
      lines.some((l) => el.contains(l.el) && l.r.right > el.getBoundingClientRect().right + 2 && l.r.left < el.getBoundingClientRect().right)) add('cut', el, `${el.scrollWidth - el.clientWidth}px hidden`)
    const kids = [...el.children].filter((k) => { const r = k.getBoundingClientRect(); return r.width > 20 && r.height > 14 && shown(k) && !/fixed|absolute|sticky/.test(css(k).position) && css(k).display !== 'inline' })
    if (kids.length < 2) continue
    const boxes = kids.filter((k) => drawn(k) || k.matches(pressable)).map((k) => ({ k, r: k.getBoundingClientRect() }))
    if (boxes.length < 2 || boxes.length !== kids.length || /table|row-group/.test(s.display) || el.closest('table')) continue
    const across = boxes.every(({ r }) => Math.abs(r.top - boxes[0].r.top) < 4)
    const down = boxes.every(({ r }) => Math.abs(r.left - boxes[0].r.left) < 4)
    if (!across && !down) continue
    // As drawn, not as written: a row may put its main action first in the page and last on screen.
    boxes.sort((a, b) => (across ? a.r.left - b.r.left : a.r.top - b.r.top))
    const gaps = boxes.slice(1).map(({ r }, i) => (across ? r.left - boxes[i].r.right : r.top - boxes[i].r.bottom))
    if (gaps.length > 1 && !/space-(between|around|evenly)/.test(s.justifyContent) && Math.max(...gaps) - Math.min(...gaps) > 3 && Math.max(...gaps) < 60) add('uneven', el, `gaps ${[...new Set(gaps.map((g) => Math.round(g)))].join(', ')}px`)
    const tight = Math.min(...gaps)
    // A segmented control is one thing: short options inside a drawn track, or a row of equal small cells.
    const joined = boxes.every(({ r }) => r.height <= 44) && (drawn(el) || boxes.length > 6)
    if (tight > 0.5 && tight < 4 && !joined) add('cramped', el, `${tight.toFixed(0)}px between ${name(boxes[0].k)}`)
  }

  // A heading belongs to what follows it, so it must sit nearer to that than to what came before.
  for (const h of root.querySelectorAll('h2,h3,h4')) {
    // A closed row that opens on itself is a heading for a reader, and heads nothing on screen yet.
    if (!shown(h) || layer(h) || h.querySelector(':scope > button[aria-expanded="false"]:only-child')) continue
    const r = h.getBoundingClientRect(), near = (dir) => {
      for (let e = h; e && e !== root; e = e.parentElement) {
        for (let k = e[dir]; k; k = k[dir]) { const b = k.getBoundingClientRect(); if (b.height > (dir === 'previousElementSibling' ? 17 : 2) && shown(k) && !/absolute|fixed/.test(css(k).position)) return b }
        if (drawn(e) && e !== h) return null
      }
      return null
    }
    const up = near('previousElementSibling'), down = near('nextElementSibling')
    if (!up || !down || up.bottom > r.top + 1 || down.top < r.bottom - 1) continue
    const above = r.top - up.bottom, below = down.top - r.bottom
    if (above + 3 < below) add('heading', h, `${above.toFixed(0)}px above, ${below.toFixed(0)}px below`)
  }
  return out.sort((a, b) => b.n - a.n)
}
