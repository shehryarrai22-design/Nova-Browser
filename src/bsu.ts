export type BSUResult = { html: string; title: string }
function escapeHtml(value: string) { return value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;') }
function readAttribute(source: string, name: string) { const match = source.match(new RegExp(name + '="([^"]*)"', 'i')); return match ? match[1] : '' }
export function compileBSU(source: string): BSUResult {
  if (source.length > 2000000) throw new Error('This BSU file is too large to open.')
  const tokens = source.match(/<\/?bsu-[a-z-]+\b[^>]*>|[^<]+|<(?!\/?bsu-)[^>]*>/gi) || []
  let title = 'BSU Page'
  const output: string[] = []
  const stack: string[] = []
  const tags: Record<string,string> = {'bsu-page':'main','bsu-text':'p','bsu-button':'button','bsu-link':'a'}
  for (const token of tokens) {
    if (!token.startsWith('<')) { output.push(escapeHtml(token)); continue }
    const match = token.match(/^<\s*(\/)?\s*(bsu-[a-z-]+)\b([^>]*)>$/i)
    if (!match) { output.push(escapeHtml(token)); continue }
    const closing = Boolean(match[1]), name = match[2].toLowerCase(), attrs = match[3] || ''
    if (closing) {
      const expected = stack.pop() || ''
      if (expected.split(':')[0] !== name) throw new Error('Invalid BSU structure: unexpected closing tag ' + name + '.')
      output.push(name === 'bsu-page' ? '</main>' : name === 'bsu-heading' ? '</h' + expected.split(':')[1] + '>' : name === 'bsu-text' ? '</p>' : name === 'bsu-button' ? '</button>' : '</a>')
      continue
    }
    if (name === 'bsu-heading') { const level = Math.max(1,Math.min(6,Number(readAttribute(attrs,'level') || 1))); output.push('<h'+level+'>'); stack.push(name+':'+level); continue }
    if (!tags[name]) throw new Error('Unknown BSU tag: ' + name + '.')
    if (name === 'bsu-page') { title = readAttribute(attrs,'title') || title; output.push('<main>') }
    else if (name === 'bsu-button') output.push('<button type="button">')
    else if (name === 'bsu-link') {
      const href = readAttribute(attrs,'href'); let safeHref = '#'
      try { const url = new URL(href); if (url.protocol === 'http:' || url.protocol === 'https:') safeHref = url.href } catch {}
      output.push('<a href="' + escapeHtml(safeHref) + '">')
    } else output.push('<p>')
    stack.push(name)
  }
  if (stack.length) throw new Error('BSU file has an unclosed tag: ' + stack[stack.length-1] + '.')
  const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escapeHtml(title)+'</title></head><body>'+output.join('')+'</body></html>'
  return {html,title}
}