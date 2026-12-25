export type BSUResult = { html: string; title: string }

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function readAttribute(source: string, name: string) {
  const match = source.match(new RegExp('(?:^|\\s)' + name + '\\s*=\\s*("([^"]*)"|\\'([^\\']*)\\')', 'i'))
  return match ? (match[2] ?? match[3] ?? '') : ''
}

export function compileBSU(source: string): BSUResult {
  if (source.length > 2_000_000) throw new Error('This BSU file is too large to open.')
  const tokens = source.match(/<\\/?bsu-[a-z-]+\\b[^>]*>|[^<]+|<(?!\\/?bsu-)[^>]*>/gi) || []
  let title = 'BSU Page'
  const output: string[] = []
  const stack: string[] = []
  const tags: Record<string, string> = {
    'bsu-page': 'main',
    'bsu-text': 'p',
    'bsu-button': 'button',
    'bsu-link': 'a'
  }

  for (const token of tokens) {
    if (!token.startsWith('<')) {
      output.push(escapeHtml(token))
      continue
    }
    const match = token.match(/^<\\s*(\\/)?\\s*(bsu-[a-z-]+)\\b([^>]*)>$/i)
    if (!match) {
      output.push(escapeHtml(token))
      continue
    }
    const closing = Boolean(match[1])
    const name = match[2].toLowerCase()
    const attributes = match[3] || ''
    if (closing) {
      const expected = stack.pop()
      if (expected !== name) throw new Error('Invalid BSU structure: unexpected closing tag ' + name + '.')
      output.push(name === 'bsu-page' ? '</main>' : name === 'bsu-heading' ? '</h2>' : name === 'bsu-text' ? '</p>' : name === 'bsu-button' ? '</button>' : '</a>')
      continue
    }
    if (name === 'bsu-heading') {
      const level = Math.max(1, Math.min(6, Number(readAttribute(attributes, 'level') || 1)))
      output.push('<h' + level + '>')
      stack.push(name + ':' + level)
      continue
    }
    if (!tags[name]) throw new Error('Unknown BSU tag: ' + name + '.')
    if (name === 'bsu-page') {
      title = readAttribute(attributes, 'title') || title
      output.push('<main class="bsu-page">')
    } else if (name === 'bsu-button') {
      output.push('<button type="button" class="bsu-button">')
    } else if (name === 'bsu-link') {
      const href = readAttribute(attributes, 'href')
      let safeHref = '#'
      try { const url = new URL(href); if (url.protocol === 'http:' || url.protocol === 'https:') safeHref = url.href } catch {}
      output.push('<a class="bsu-link" href="' + escapeHtml(safeHref) + '" target="_blank" rel="noopener noreferrer">')
    } else {
      output.push('<p class="bsu-text">')
    }
    stack.push(name)
  }
  if (stack.length) throw new Error('BSU file has an unclosed tag: ' + stack[stack.length - 1] + '.')
  const document = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escapeHtml(title) + '</title><style>*{box-sizing:border-box}body{margin:0;padding:48px 24px;background:#f5f7fb;color:#182033;font:16px/1.6 system-ui,sans-serif}.bsu-page{max-width:900px;margin:40px auto;padding:40px;background:#fff;border:1px solid #e5e9f2;border-radius:20px;box-shadow:0 12px 40px #1b2b4a12}h1,h2,h3,h4,h5,h6{line-height:1.2;margin:0 0 18px}.bsu-text{margin:0 0 18px;color:#536078}.bsu-button{border:0;border-radius:10px;padding:11px 18px;background:#6558e8;color:white;font:inherit;cursor:pointer}.bsu-link{display:inline-block;margin-left:14px;color:#5548d9;text-decoration:none;font-weight:600}.bsu-link:hover{text-decoration:underline}</style></head><body>' + output.join('') + '</body></html>'
  return { html: document, title }
}
