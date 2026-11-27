/**
 * Static contract checks for the browser half.
 *
 * There is no browser control in this environment, so the page is verified the
 * way the Harness UI guide allows: the bundle's syntax, its manifest wiring, and
 * the rules a page must follow — theme tokens only, no Harness Client package
 * imports, visible text through the locale service. Behaviour that needs a real
 * DOM stays unverified and is reported as such.
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('..', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

const pkg = JSON.parse(read('package.json'))
const client = read('client.js')
const patch = read('cordis.patch.yml')

/** The keys declared in one dictionary literal. */
function dictionaryKeys(name) {
  const start = client.indexOf(`const ${name} = {`)
  assert.notEqual(start, -1, `the ${name} dictionary exists`)
  const end = client.indexOf('\n    }\n', start)
  assert.notEqual(end, -1, `the ${name} dictionary ends`)
  const block = client.slice(start, end)
  return [...block.matchAll(/^\s{6}([A-Za-z][A-Za-z0-9]*):\s/gmu)].map(match => match[1])
}

test('the browser bundle is syntactically valid and asks only for React', () => {
  execFileSync(process.execPath, ['--check', new URL('client.js', root).pathname], { stdio: 'pipe' })
  const requires = [...client.matchAll(/require\('([^']+)'\)/gu)].map(match => match[1])
  assert.deepEqual([...new Set(requires)], ['react'], 'React comes from the browser module table')
  assert.equal(/require\('@deepseek-ai\//u.test(client), false, 'no Harness Client package is imported')
  assert.equal(/(^|\n)\s*import\s/u.test(client), false, 'the bundle is a plain loader factory')
})

test('the module id equals the package name and the manifest points at it', () => {
  const id = client.match(/__ModuleLoader__\.load\(\{\s*\n\s*id: '([^']+)'/u)
  assert.notEqual(id, null, 'the bundle registers an id')
  assert.equal(id[1], pkg.name)
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-settings-shell'])
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.files.includes('client.js'), true, 'the bundle ships with the package')
  assert.match(patch, new RegExp(`name: ${pkg.name}`, 'u'), 'the patch inserts the package')
})

test('the page registers one settings section and leaves the shell alone', () => {
  assert.match(client, /ctx\.slots\.inject\('settings\.section', \(\) => ctx\.slots\.register\(\{/u)
  assert.match(client, /name: 'settings\.section'/u)
  assert.match(client, /id: 'memory'/u)
  assert.equal(/document\.body/u.test(client), false, 'nothing is appended to the document')
  assert.equal(/createRoot|hydrate\(/u.test(client), false, 'the app root is not replaced')
})

test('styles use theme tokens and no literal colors', () => {
  const literals = [...client.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/gu)].map(match => match[0])
  assert.deepEqual(literals, [], 'no hex, rgb() or hsl() color is hardcoded')
  const tokens = [...new Set([...client.matchAll(/var\((--[a-z0-9-]+)\)/gu)].map(match => match[1]))]
  assert.equal(tokens.length >= 5, true, 'the page inherits the host theme')
  for (const token of tokens) {
    assert.match(token, /^--(dsw-alias|ds-font)-/u, `${token} is a host theme token`)
  }
})

test('visible text goes through the locale service in both languages', () => {
  assert.match(client, /ctx\.locale\.register\(NS, \{ zh, en \}\)/u)
  const zh = dictionaryKeys('zh')
  const en = dictionaryKeys('en')
  assert.equal(zh.length > 40, true, 'the dictionary is substantial')
  assert.deepEqual([...zh].sort(), [...en].sort(), 'both languages carry the same keys')
  for (const name of ['zh', 'en']) {
    const keys = dictionaryKeys(name)
    assert.equal(new Set(keys).size, keys.length, `${name} has no duplicate keys`)
  }
})

test('the page reads only its own Host prefix', () => {
  const api = client.match(/const API = '([^']+)'/u)
  assert.notEqual(api, null)
  assert.equal(api[1], '/memory/api', 'the page talks to its own route, not to /api')
  assert.equal(/['"`]\/api\//u.test(client), false, 'no other Host surface is addressed')
})

test('every string the page asks for exists, and no translation is orphaned', () => {
  const zh = new Set(dictionaryKeys('zh'))
  const en = new Set(dictionaryKeys('en'))
  const literal = [...client.matchAll(/\bt\('([A-Za-z][A-Za-z0-9_]*)'/gu)].map(match => match[1])
  // The singleton editor renders t(name) for the two files it edits.
  const used = new Set([...literal, 'identity', 'user'])
  assert.deepEqual([...used].filter(key => !zh.has(key) || !en.has(key)), [],
    'a missing key would be printed as its own camelCase identifier')
  assert.deepEqual([...zh].filter(key => !used.has(key)), [], 'every translation is reachable')
})

/**
 * Top-level argument count of every `h(Name, …)` call site.
 *
 * The page is hand-written JSX-free code, so a misplaced closing parenthesis
 * silently turns the children argument into a trailing sibling instead of a
 * syntax error — React then receives `[children, sibling]` where the component
 * expects a function.
 */
function callArguments(name) {
  const rows = []
  const pattern = new RegExp(`h\\(${name},`, 'gu')
  for (const match of client.matchAll(pattern)) {
    const start = match.index + 1
    let depth = 0
    let index = start
    let argStart = start + 1
    let count = 0
    let quote = null
    for (; index < client.length; index += 1) {
      const character = client[index]
      if (quote !== null) {
        if (character === '\\') { index += 1; continue }
        if (character === quote) quote = null
        continue
      }
      if (character === '"' || character === "'" || character === '`') { quote = character; continue }
      if (character === '(' || character === '[' || character === '{') depth += 1
      else if (character === ')' || character === ']' || character === '}') {
        depth -= 1
        if (depth === 0) { count += 1; break }
      } else if (character === ',' && depth === 1) { argStart = index + 1; count += 1 }
    }
    rows.push({ line: client.slice(0, match.index).split('\n').length, args: count })
  }
  return rows
}

test('every Panel call site passes props and one children function', () => {
  const rows = callArguments('Panel')
  assert.ok(rows.length >= 6, 'the panels are rendered through Panel')
  const wrong = rows.filter(row => row.args !== 3)
  assert.deepEqual(wrong, [], 'a fourth argument means a stray parenthesis turned children into a list')
})

test('a panel that throws cannot blank the whole section', () => {
  assert.match(client, /class PanelBoundary extends React\.Component/u, 'the boundary component exists')
  assert.match(client, /static getDerivedStateFromError\(error\)/u, 'it catches render errors')
  assert.match(client, /panelFailed/u, 'it shows a localized message instead of nothing')
  assert.match(client, /h\(PanelBoundary, \{ t \}, panels\[item\.id\]\(\)\)/u, 'each panel sits inside the boundary')
  assert.match(client, /\}, Section\)/u, 'the section itself is wrapped as well')
})
