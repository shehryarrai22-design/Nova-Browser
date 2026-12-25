export type BSUResult = { html: string; title: string }

type OpenTag = { name: string; outputName: string; line: number; voidTag: boolean }

const HTML_TAGS = new Set((
  'a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption ' +
  'cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption ' +
  'figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li ' +
  'link main map mark menu meta meter nav noscript object ol optgroup option output p picture pre progress ' +
  'q rp rt ruby s samp script search section select slot small source span strong style sub summary sup ' +
  'table tbody td template textarea tfoot th thead time title tr track u ul var video wbr'
).split(/\s+/))

const VOID_TAGS = new Set(['area','base','br','col','embed','hr','img','input','link','meta','source','track','wbr'])
const URL_ATTRIBUTES = new Set(['href','src','action','formaction','poster','cite','xlink:href'])

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function lineAt(source: string, index: number) {
  return source.slice(0, index).split(/\r\n|\r|\n/).length
}

function fail(line: number, message: string): never {
  throw new Error('BSU error on line ' + line + ': ' + message)
}

function findTagEnd(source: string, start: number) {
  let quote = ''
  for (let i = start + 1; i < source.length; i++) {
    const char = source[i]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '>') return i
  }
  return -1
}

function safeUrl(value: string, attribute: string) {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (/^(https?:|mailto:|tel:|#|\/)/i.test(trimmed)) return trimmed
  if (attribute === 'src' || attribute === 'poster') {
    if (/^data:image\/(png|jpeg|gif|webp|svg\+xml);/i.test(trimmed)) return trimmed
  }
  return ''
}

function parseAttributes(source: string, line: number) {
  const attrs: string[] = []
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+)))?/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(source))) {
    const name = match[1].toLowerCase()
    if (!/^[a-z_:][a-z0-9:._-]*$/i.test(name)) fail(line, 'invalid attribute name "' + name + '".')
    if (name.startsWith('on') || name === 'srcdoc') fail(line, 'event-handler and srcdoc attributes are not allowed. BSU scripting will be handled by BPL.')
    let value = match[2] ?? match[3] ?? match[4]
    if (URL_ATTRIBUTES.has(name)) {
      if (value === undefined) value = ''
      value = safeUrl(value, name)
      if (!value) fail(line, 'unsafe or unsupported URL in "' + name + '". Use a valid http:// or https:// URL.')
    }
    if (value === undefined) attrs.push(name)
    else attrs.push(name + '="' + escapeHtml(value) + '"')
  }
  return attrs.length ? ' ' + attrs.join(' ') : ''
}

export function compileBSU(source: string): BSUResult {
  if (source.length > 2000000) throw new Error('This BSU file is too large to open.')

  let title = 'BSU Page'
  const output: string[] = []
  const stack: OpenTag[] = []
  let cursor = 0

  while (cursor < source.length) {
    const open = source.indexOf('<', cursor)
    if (open < 0) {
      const text = source.slice(cursor)
      output.push(stack[stack.length - 1]?.outputName === 'script' || stack[stack.length - 1]?.outputName === 'style' ? text : escapeHtml(text))
      break
    }
    if (open > cursor) {
      const text = source.slice(cursor, open)
      const raw = stack[stack.length - 1]?.outputName
      output.push(raw === 'script' || raw === 'style' ? text : escapeHtml(text))
    }

    if (source.startsWith('<!--', open)) {
      const endComment = source.indexOf('-->', open + 4)
      if (endComment < 0) fail(lineAt(source, open), 'comment was never closed with -->.')
      output.push(source.slice(open, endComment + 3))
      cursor = endComment + 3
      continue
    }

    const end = findTagEnd(source, open)
    if (end < 0) {
      if (/^<\/?bsu-/i.test(source.slice(open))) fail(lineAt(source, open), 'incomplete tag. Check that the tag has a closing >.')
      output.push('&lt;')
      cursor = open + 1
      continue
    }

    const token = source.slice(open, end + 1)
    const match = token.match(/^<\s*(\/)?\s*(bsu-[a-z0-9-]+)\b([\s\S]*?)>$/i)
    if (!match) {
      output.push(escapeHtml(token))
      cursor = end + 1
      continue
    }

    const closing = Boolean(match[1])
    const name = match[2].toLowerCase()
    const rawAttrs = match[3] || ''
    const line = lineAt(source, open)
    const requestedName = name.slice(4)
    const aliases: Record<string, string> = { image:'img', paragraph:'p', container:'div', list:'ul', item:'li', 'ordered-list':'ol', 'unordered-list':'ul', heading:'h1', text:'p', link:'a', page:'main' }
    const tagName = aliases[requestedName] || requestedName

    if (!HTML_TAGS.has(tagName) && !['page','heading','text','link','image','paragraph','container','list','item','ordered-list','unordered-list'].includes(requestedName)) {
      fail(line, 'unknown BSU element <' + name + '>.')
    }

    const outputName = tagName

    if (closing) {
      const expected = stack[stack.length - 1]
      if (!expected) fail(line, 'unexpected closing tag </' + name + '>.')
      if (expected.name !== name) fail(line, 'unexpected closing tag </' + name + '>. Expected </' + expected.name + '> for the tag opened on line ' + expected.line + '.')
      stack.pop()
      if (!expected.voidTag) output.push('</' + expected.outputName + '>')
      cursor = end + 1
      continue
    }

    if (VOID_TAGS.has(tagName) && /\/\s*$/.test(rawAttrs)) {
      // Self-closing syntax is accepted for void elements.
    }

    let attrsSource = rawAttrs.replace(/\/\s*$/, '')
    let attrs = ''
    if (requestedName === 'heading') {
      const levelMatch = attrsSource.match(/\blevel\s*=\s*(?:"([1-6])"|'([1-6])'|([1-6]))/i)
      const level = Number(levelMatch?.[1] ?? levelMatch?.[2] ?? levelMatch?.[3] ?? 1)
      if (!Number.isInteger(level) || level < 1 || level > 6) fail(line, 'bsu-heading level must be a number from 1 to 6.')
      attrsSource = attrsSource.replace(/\blevel\s*=\s*(?:"[1-6]"|'[1-6]'|[1-6])/i, '')
      attrs = parseAttributes(attrsSource, line)
      output.push('<h' + level + attrs + '>')
      stack.push({ name, outputName: 'h' + level, line, voidTag: false })
      cursor = end + 1
      continue
    }

    if (requestedName === 'page') {
      const titleMatch = attrsSource.match(/\btitle\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/i)
      title = titleMatch?.[1] ?? titleMatch?.[2] ?? titleMatch?.[3] ?? title
      attrsSource = attrsSource.replace(/\btitle\s*=\s*(?:"[^"]*"|'[^']*'|[^\s]+)/i, '')
    }

    attrs = parseAttributes(attrsSource, line)
    if (requestedName === 'link') {
      const hrefMatch = attrsSource.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/i)
      const href = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? ''
      if (!href || !safeUrl(href, 'href')) fail(line, 'bsu-link needs a valid href URL.')
      attrs = parseAttributes(attrsSource, line).replace(/\s+target="[^"]*"/i, '').replace(/\s+rel="[^"]*"/i, '') + ' target="_blank" rel="noopener noreferrer"'
    }

    const isVoid = VOID_TAGS.has(tagName)
    output.push('<' + outputName + attrs + (isVoid ? '>' : '>'))
    if (!isVoid) stack.push({ name, outputName, line, voidTag: false })
    cursor = end + 1
  }

  if (stack.length) {
    const unclosed = stack[stack.length - 1]
    fail(unclosed.line, 'tag <' + unclosed.name + '> opened here was never closed.')
  }

  const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escapeHtml(title) + '</title></head><body>' + output.join('') + '</body></html>'
  return { html, title }
}
