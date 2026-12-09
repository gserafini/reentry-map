/** Flesch-Kincaid grade level, computed in code (no model). Information only, never a gate. */
function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, '')
  if (!w) return 0
  if (w.length <= 3) return 1
  const stripped = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '')
  const groups = stripped.match(/[aeiouy]{1,2}/g)
  return Math.max(1, groups ? groups.length : 1)
}

export interface Readability {
  grade: number
  words: number
  sentences: number
}

/**
 * Lines without end punctuation (headings, buttons, labels) count as one sentence each,
 * which is how a screen reader would read them. Lines of fewer than two words are skipped.
 */
export function fleschKincaid(text: string): Readability {
  const lines = text
    .split(/\n+/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.split(' ').length >= 2)
  let words = 0
  let syl = 0
  let sentences = 0
  for (const line of lines) {
    const ws = line.split(/\s+/).filter((w) => /[a-z]/i.test(w))
    words += ws.length
    syl += ws.reduce((n, w) => n + syllables(w), 0)
    sentences += Math.max(1, (line.match(/[.!?]+(\s|$)/g) || []).length)
  }
  if (!words || !sentences) return { grade: 0, words, sentences }
  const grade = 0.39 * (words / sentences) + 11.8 * (syl / words) - 15.59
  return { grade: Math.round(grade * 10) / 10, words, sentences }
}
