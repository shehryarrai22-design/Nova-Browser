export type BSUResult = { html: string; title: string }

type OpenTag = { name: string; level?: number; line: number }

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function readAttribute(source: string, name: string) {
  const match = source.match(new RegExp('\\b' + name + '\\s*=\\s*"([^"]*)"', 'i'))
  return match ? match[1] : ''
}

function lineAt(source: string, index: number) {
  return source.slice(0, index).split(/\\r\\n|\\r|\\n/).length
}

function fail(line: number, message: string): never {
  throw new Error('BSU error on line ' + line + ': ' + message)
}

export function compileBSU(source: string): BSUResult {
  if (source.length > 2000000) throw new Error('This BSU file is too large to open.')

  // Catch unfinished BSU tags instead of silently treating them as plain text.
  const incompleteTag = /<\\/?bsu-[^>\\r\\n]*(?:\\r?\\n|$)/gi
  for (const match of source.matchAll(incompleteTag)) {
    fail(lineAt(source, match.index ?? 0), 'incomplete tag. Check that the tag has a closing >.')
  }

  let title = 'BSU Page'
  const output: string[] = []
  const stack: OpenTag[] = []
  const tags: Record<string, string> = {
    'bsu-page': 'main',
    'bsu-text': 'p',
    'bsu-button': 'button',
    'bsu-link': 'a'
  }
  const tokenPattern = /<\\/?bsu-[a-z-]+\\b[^>]*>|[^<]+|<(?!\\/?bsu-)[^>]*>/gi

  for (const found of source.matchAll(tokenPattern)) {
    const token = found[0]
    const line = lineAt(source, found.index ?? 0)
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
    const attrs = match[3] || ''

    if (closing) {
      const expected = stack[stack.length - 1]
      if (!expected) fail(line, 'unexpected closing tag </' + name + '>.')
      if (expected.name !== name) fail(line, 'unexpected closing tag </' + name + '>. Expected </' + expected.name + '> for the tag opened on line ' + expected.line + '.')
      stack.pop()
      output.push(name === 'bsu-page' ? '</main>' : name === 'bsu-heading' ? '</h' + expected.level + '>' : name === 'bsu-text' ? '</p>' : name === 'bsu-button' ? '</button>' : '</a>')
      continue
    }

    if (name === 'bsu-heading') {
      const rawLevel = readAttribute(attrs, 'level')
      const level = Number(rawLevel || 1)
      if (!Number.isInteger(level) || level < 1 || level > 6) fail(line, 'bsu-heading level must be a number from 1 to 6.')
      output.push('<h' + level + '>')
      stack.push({ name, level, line })
      continue
    }

    if (!tags[name]) fail(line, 'unknown tag <' + name + '>.')

    if (name === 'bsu-page') {
      title = readAttribute(attrs, 'title') || title
      output.push('<main>')
    } else if (name === 'bsu-button') {
      output.push('<button type="button">')
    } else if (name === 'bsu-link') {
      const href = readAttribute(attrs, 'href')
      let safeHref = '#'
      try {
        const url = new URL(href)
        if (url.protocol === 'http:' || url.protocol === 'https:') safeHref = url.href
      } catch {}
      output.push('<a href="' + escapeHtml(safeHref) + '" target="_blank" rel="noopener noreferrer">')
    } else {
      output.push('<p>')
    }
    stack.push({ name, line })
  }

  if (stack.length) {
    const unclosed = stack[stack.length - 1]
    fail(unclosed.line, 'tag <' + unclosed.name + '> opened here was never closed.')
  }

  const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escapeHtml(title) + '</title></head><body>' + output.join('') + '</body></html>'
  return { html, title }
}
