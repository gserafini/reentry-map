import type { Page } from '@playwright/test'

/** What is focused right now, and whether a keyboard user can see it. */
export interface FocusInfo {
  tag: string
  label: string
  href: string | null
  visible: boolean
  insideModal: boolean
  outline: string
}

export async function activeInfo(page: Page): Promise<FocusInfo> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    if (!el || el === document.body)
      return { tag: 'body', label: '', href: null, visible: false, insideModal: false, outline: '' }
    const cs = getComputedStyle(el)
    const outlined = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0
    const shadow = cs.boxShadow !== 'none'
    const mui = /Mui-focusVisible/.test(el.className) || el.closest('.Mui-focusVisible') !== null
    // MUI inputs show focus on their outlined wrapper (the fieldset) instead of the input.
    const wrapper = el.closest('.Mui-focused') !== null
    const label =
      el.getAttribute('aria-label') ||
      (el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent) ||
      el.textContent ||
      el.getAttribute('placeholder') ||
      ''
    return {
      tag: el.tagName.toLowerCase(),
      label: label.replace(/\s+/g, ' ').trim().slice(0, 80),
      href: el.getAttribute('href'),
      visible: outlined || shadow || mui || wrapper,
      insideModal: el.closest('[role="dialog"], .MuiDrawer-root, .MuiModal-root') !== null,
      outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.boxShadow !== 'none' ? 'shadow' : ''}`,
    }
  })
}

/**
 * Press Tab until `match` accepts the focused element (at most `max` presses).
 * Returns the focus snapshot at the stop (or null) and how many presses it took.
 */
export async function tabTo(
  page: Page,
  match: (f: FocusInfo) => boolean,
  max = 150
): Promise<{ found: FocusInfo | null; presses: number }> {
  for (let i = 1; i <= max; i++) {
    await page.keyboard.press('Tab')
    const f = await activeInfo(page)
    if (match(f)) return { found: f, presses: i }
  }
  return { found: null, presses: max }
}

/** Tab through a modal: focus must stay inside it every time. Returns the presses that escaped. */
export async function escapesModal(page: Page, presses = 14): Promise<number> {
  let escaped = 0
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press('Tab')
    if (!(await activeInfo(page)).insideModal) escaped++
  }
  // And backwards.
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Shift+Tab')
    if (!(await activeInfo(page)).insideModal) escaped++
  }
  return escaped
}

/** Landmarks a page must expose, by role and accessible name. */
export async function landmarkCounts(page: Page, names: Record<string, [string, string?]>) {
  const out: Record<string, number> = {}
  for (const [key, [role, name]] of Object.entries(names)) {
    out[key] = await page
      .getByRole(role as 'main', name ? { name, exact: true } : undefined)
      .count()
  }
  return out
}
