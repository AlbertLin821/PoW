// Side-by-side comparison helpers that run inside each preview frame.
//
// The parent page owns the logic; this module only talks to the rendered document:
// - scroll sync: report which paragraph is at the top of the view, and scroll to one on request
// - marks: highlight the paragraphs the parent lists (block index + text check)
//
// Paragraphs are located by the viewer's data-docx-source-id, ".../word/document.xml/body/<block>",
// where <block> counts body-level paragraphs and tables. The backend reports the same index.

type Mark = {block: number; text: string; label: string}
type Marks = {enabled: boolean; tone: 'pending' | 'done'; items: Mark[]}

const BODY = '/word/document.xml/body/'
const HOST = '[data-docx-paragraph-host][data-docx-source-id*="' + BODY + '"]'

function blockOf(el: Element): number | undefined {
  const id = el.getAttribute('data-docx-source-id') || ''
  const match = id.slice(id.indexOf(BODY) + BODY.length).match(/^(\d+)/)
  return match ? Number(match[1]) : undefined
}
// Only top-level paragraphs: ".../body/<n>" with nothing after the number.
function topLevel(el: Element) {
  return /\/body\/\d+$/.test(el.getAttribute('data-docx-source-id') || '')
}
const compact = (s: string) => s.replace(/\s+/g, '').slice(0, 16)

function scroller(): HTMLElement | null {
  let el = document.querySelector(HOST)?.parentElement || null
  while (el && el !== document.body) {
    const style = getComputedStyle(el)
    if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) return el
    el = el.parentElement
  }
  return null
}

export function setupCompare(job: string | null) {
  // ---- marks ----
  const style = document.createElement('style')
  style.textContent = `
    [data-pow-mark] { border-radius: 2px; transition: background-color 120ms; }
    [data-pow-mark=pending] { background: rgb(245 166 35 / 0.16); box-shadow: -6px 0 0 rgb(214 133 0 / 0.75); }
    [data-pow-mark=done] { background: rgb(35 160 87 / 0.12); box-shadow: -6px 0 0 rgb(29 140 72 / 0.7); }
  `
  document.head.append(style)

  let marks: Marks = {enabled: false, tone: 'done', items: []}
  let byBlock = new Map<number, Mark>()
  let pending = false
  const apply = () => {
    pending = false
    for (const el of document.querySelectorAll<HTMLElement>(HOST)) {
      const block = blockOf(el)
      const mark = marks.enabled && topLevel(el) && block !== undefined ? byBlock.get(block) : undefined
      // Skip rather than mislabel when the rendered text does not match what the backend saw.
      if (mark && compact(el.textContent || '') === compact(mark.text)) {
        if (el.dataset.powMark !== marks.tone) el.dataset.powMark = marks.tone
        if (el.title !== mark.label) el.title = mark.label
      } else if (el.dataset.powMark) {
        delete el.dataset.powMark
        el.removeAttribute('title')
      }
    }
  }
  const schedule = () => {
    if (!pending) {
      pending = true
      requestAnimationFrame(apply)
    }
  }
  // The viewer renders pages lazily; re-apply when new paragraphs appear.
  new MutationObserver(schedule).observe(document.body, {childList: true, subtree: true})

  // ---- scroll sync ----
  let box: HTMLElement | null = null
  let expectedTop = -1
  let queued = false
  const report = () => {
    queued = false
    if (!box) return
    const top = box.getBoundingClientRect().top
    const max = box.scrollHeight - box.clientHeight
    let anchor: {block: number; fraction: number} | undefined
    for (const el of box.querySelectorAll(HOST)) {
      if (!topLevel(el)) continue
      const rect = el.getBoundingClientRect()
      if (rect.bottom <= top + 1) continue
      const block = blockOf(el)
      if (block === undefined) continue
      anchor = {block, fraction: rect.height ? Math.max(0, (top - rect.top) / rect.height) : 0}
      break
    }
    parent.postMessage({type: 'scroll-sync', job, ratio: max > 0 ? box.scrollTop / max : 0, ...anchor}, '*')
  }
  const onScroll = () => {
    if (!box) return
    // Ignore the scroll we caused ourselves, so the two frames do not bounce.
    if (expectedTop >= 0 && Math.abs(box.scrollTop - expectedTop) < 2) {
      expectedTop = -1
      return
    }
    expectedTop = -1
    if (!queued) {
      queued = true
      requestAnimationFrame(report)
    }
  }
  const attach = () => {
    const found = scroller()
    if (found === box) return
    box?.removeEventListener('scroll', onScroll)
    box = found
    box?.addEventListener('scroll', onScroll, {passive: true})
  }
  new MutationObserver(attach).observe(document.body, {childList: true, subtree: true})

  const scrollTo = (data: {block?: number; fraction?: number; ratio: number}) => {
    attach()
    if (!box) return
    const max = box.scrollHeight - box.clientHeight
    let target = Math.round(data.ratio * max)
    if (data.block !== undefined) {
      const el = [...box.querySelectorAll(HOST)].find(e => topLevel(e) && blockOf(e) === data.block)
      if (el) {
        const rect = el.getBoundingClientRect()
        target = box.scrollTop + rect.top - box.getBoundingClientRect().top + (data.fraction || 0) * rect.height
      }
    }
    target = Math.max(0, Math.min(max, Math.round(target)))
    if (Math.abs(target - box.scrollTop) < 2) return
    expectedTop = target
    box.scrollTop = target
  }

  addEventListener('message', event => {
    if (event.source !== parent || event.data?.job !== job) return
    if (event.data.type === 'scroll-to' && typeof event.data.ratio === 'number') scrollTo(event.data)
    if (event.data.type === 'marks' && Array.isArray(event.data.items)) {
      marks = {enabled: !!event.data.enabled, tone: event.data.tone === 'pending' ? 'pending' : 'done', items: event.data.items}
      byBlock = new Map(marks.items.map(m => [m.block, m]))
      schedule()
    }
  })
}
