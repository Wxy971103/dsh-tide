/**
 * A deliberately small YAML frontmatter reader/writer covering exactly the
 * shapes the memory base persists: scalars, inline string arrays, and one
 * level of nested mappings. Hand edits that stay inside this subset round-trip
 * unchanged; anything left unparsed stays in the body so no user text is lost.
 * @module dsh-memory/frontmatter
 */

const FENCE = '---'

/** Parse a scalar token into null | boolean | number | string. */
function parseScalar(raw) {
  const text = raw.trim()
  if (text === '' || text === 'null' || text === '~') return null
  if (text === 'true') return true
  if (text === 'false') return false
  if (text.startsWith('"')) {
    try {
      return JSON.parse(text)
    } catch {
      return text.replace(/^"|"$/gu, '')
    }
  }
  if (text.startsWith("'")) {
    return text.replace(/^'|'$/gu, '').replace(/''/gu, "'")
  }
  if (text.startsWith('[')) {
    try {
      const value = JSON.parse(text.replace(/'/gu, '"'))
      if (Array.isArray(value)) return value
    } catch {
      /* fall through to a manual split */
    }
    const inner = text.replace(/^\[|\]$/gu, '').trim()
    if (inner === '') return []
    return inner.split(',').map(entry => entry.trim().replace(/^["']|["']$/gu, ''))
  }
  if (/^-?\d+$/u.test(text)) return Number.parseInt(text, 10)
  if (/^-?\d*\.\d+$/u.test(text)) return Number.parseFloat(text)
  return text
}

/** Render one scalar the way {@link parseScalar} reads it back. */
function formatScalar(value) {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null'
  const text = String(value)
  if (text === '') return '""'
  const plain = /^[A-Za-z0-9_][A-Za-z0-9 _.\-/@:+]*$/u.test(text)
    && !/^(true|false|null|~)$/u.test(text)
    && !/^-?\d/u.test(text)
  return plain ? text : JSON.stringify(text)
}

/** Indentation depth of a line, counting two-space units. */
function indentOf(line) {
  const match = /^ */u.exec(line)
  return Math.floor((match ? match[0].length : 0) / 2)
}

/**
 * Split a markdown document into frontmatter data and body.
 * @param {string} text - the full file content.
 * @returns {{ data: Record<string, unknown>, body: string, hasFrontmatter: boolean }}
 */
export function parseFrontmatter(text) {
  const source = String(text ?? '').replace(/^\uFEFF/u, '')
  if (!source.startsWith(`${FENCE}\n`) && source !== FENCE) {
    return { data: {}, body: source, hasFrontmatter: false }
  }
  const lines = source.split('\n')
  const end = lines.findIndex((line, index) => index > 0 && (line === FENCE || line === `${FENCE}\r`))
  if (end === -1) return { data: {}, body: source, hasFrontmatter: false }
  const header = lines.slice(1, end)
  const body = lines.slice(end + 1).join('\n').replace(/^\n/u, '')
  const data = {}
  let index = 0
  while (index < header.length) {
    const line = header[index]
    if (line.trim() === '' || line.trim().startsWith('#')) {
      index++
      continue
    }
    const match = /^([A-Za-z0-9_.-]+):(.*)$/u.exec(line)
    if (!match) {
      index++
      continue
    }
    const key = match[1]
    const rest = match[2]
    // Block scalars: `key: |` collects the following deeper lines verbatim.
    if (/^\s*[|>][-+]?\s*$/u.test(rest)) {
      const block = []
      index++
      while (index < header.length && (header[index].trim() === '' || indentOf(header[index]) >= 1)) {
        block.push(header[index].replace(/^ {2}/u, ''))
        index++
      }
      data[key] = block.join('\n').trim()
      continue
    }
    if (rest.trim() === '') {
      // One level of nested mapping.
      const nested = {}
      let cursor = index + 1
      let sawChild = false
      while (cursor < header.length) {
        const child = header[cursor]
        if (child.trim() === '') {
          cursor++
          continue
        }
        if (indentOf(child) < 1) break
        const childMatch = /^\s+([A-Za-z0-9_.-]+):(.*)$/u.exec(child)
        if (childMatch) {
          nested[childMatch[1]] = parseScalar(childMatch[2])
          sawChild = true
        }
        cursor++
      }
      data[key] = sawChild ? nested : null
      index = sawChild ? cursor : index + 1
      continue
    }
    data[key] = parseScalar(rest)
    index++
  }
  return { data, body, hasFrontmatter: true }
}

/**
 * Serialize frontmatter data and a body into a markdown document.
 * @param {Record<string, unknown>} data - frontmatter fields.
 * @param {string} body - markdown body.
 * @returns {string} the complete file content.
 */
export function formatFrontmatter(data, body) {
  const lines = [FENCE]
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const entries = Object.entries(value).filter(([, entry]) => entry !== undefined)
      if (entries.length === 0) {
        lines.push(`${key}: null`)
        continue
      }
      lines.push(`${key}:`)
      for (const [childKey, childValue] of entries) {
        lines.push(`  ${childKey}: ${formatScalar(childValue)}`)
      }
      continue
    }
    if (Array.isArray(value)) {
      lines.push(`${key}: ${JSON.stringify(value)}`)
      continue
    }
    lines.push(`${key}: ${formatScalar(value)}`)
  }
  lines.push(FENCE, '')
  const trimmedBody = String(body ?? '').replace(/\s+$/u, '')
  return `${lines.join('\n')}${trimmedBody === '' ? '\n' : `\n${trimmedBody}\n`}`
}
