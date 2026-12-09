import type { APIRequestContext, APIResponse } from '@playwright/test'

/** The agents J15 reads the site as. */
export interface Agent {
  name: string
  ua: string
  token: string
}
export const AGENTS: Agent[] = [
  {
    name: 'GPTBot',
    ua: 'Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)',
    token: 'GPTBot',
  },
  {
    name: 'ClaudeBot',
    ua: 'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
    token: 'ClaudeBot',
  },
  { name: 'PerplexityBot', ua: 'PerplexityBot/1.0', token: 'PerplexityBot' },
  { name: 'ChatGPT-User', ua: 'ChatGPT-User/1.0', token: 'ChatGPT-User' },
]

const entities: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
  '#x27': "'",
  mdash: '—',
  ndash: '–',
  rsquo: '’',
  lsquo: '‘',
}
/** What a reader that runs no JavaScript sees: the HTML's text. */
export function htmlText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<template[\s\S]*?<\/template>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (entities[e.toLowerCase()] !== undefined) return entities[e.toLowerCase()]
      const n = e.startsWith('#x')
        ? parseInt(e.slice(2), 16)
        : e.startsWith('#')
          ? parseInt(e.slice(1), 10)
          : NaN
      return Number.isFinite(n) ? String.fromCodePoint(n) : m
    })
    .replace(/\s+/g, ' ')
    .trim()
}

export function jsonLd(html: string): unknown[] {
  const out: unknown[] = []
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try {
      const v = JSON.parse(m[1])
      out.push(...(Array.isArray(v) ? v : [v]))
    } catch {
      out.push({ parseError: m[1].slice(0, 80) })
    }
  }
  return out
}

let lastData = 0
/**
 * /data/ is rate limited to 60 requests a minute per client: space the requests out and retry
 * once after a 429, so the suite never trips the limit it is not testing.
 */
export async function dataGet(
  request: APIRequestContext,
  url: string,
  headers: Record<string, string> = {}
): Promise<APIResponse> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const wait = lastData + 1150 - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    lastData = Date.now()
    const res = await request.get(url, { headers, maxRedirects: 0 })
    if (res.status() !== 429) return res
    const retry = Number(res.headers()['retry-after']) || 20
    await new Promise((r) => setTimeout(r, Math.min(retry, 65) * 1000))
  }
  return request.get(url, { headers, maxRedirects: 0 })
}

/** Minimal robots.txt reader: the rules of the most specific matching group. */
export function robotsRules(text: string, token: string) {
  const groups: { agents: string[]; allow: string[]; disallow: string[] }[] = []
  let cur: (typeof groups)[number] | null = null
  let lastWasAgent = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/)
    if (!m) continue
    const key = m[1].toLowerCase()
    if (key === 'user-agent') {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], allow: [], disallow: [] }
        groups.push(cur)
      }
      cur.agents.push(m[2].toLowerCase())
      lastWasAgent = true
    } else {
      lastWasAgent = false
      if (cur && key === 'allow') cur.allow.push(m[2])
      if (cur && key === 'disallow') cur.disallow.push(m[2])
    }
  }
  const t = token.toLowerCase()
  const g =
    groups.find((x) => x.agents.some((a) => a !== '*' && t.includes(a))) ||
    groups.find((x) => x.agents.includes('*'))
  return {
    allowed(path: string): boolean {
      if (!g) return true
      const hit = (rules: string[]) =>
        rules.filter((r) => r && path.startsWith(r)).sort((a, b) => b.length - a.length)[0]
      const a = hit(g.allow)
      const d = hit(g.disallow)
      return !d || (a !== undefined && a.length >= d.length)
    },
  }
}

/** The JSON object (as serialized in the page data) that surrounds position `at`. */
export function objectAround(text: string, at: number): string {
  let depth = 0
  let start = at
  for (; start > 0; start--) {
    const c = text[start]
    if (c === '}') depth++
    if (c === '{') {
      if (depth === 0) break
      depth--
    }
  }
  depth = 0
  let end = at
  for (; end < text.length; end++) {
    const c = text[end]
    if (c === '{') depth++
    if (c === '}') {
      if (depth === 0) break
      depth--
    }
  }
  return text.slice(start, end + 1)
}
