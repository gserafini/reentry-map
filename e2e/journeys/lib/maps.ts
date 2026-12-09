import type { Page } from '@playwright/test'

export interface MapState {
  map: boolean
  mapTop: number
  mapBottom: number
  headerBottom: number
  innerHeight: number
  popupText: string
  popupInMap: boolean | null
  popupInViewport: boolean | null
  popupClearOfZoom: boolean | null
  markerInside: boolean
  zoom: number | null
}

/** Copy of the map-focus check used by the publication gate (tmp/map-focus-check.cjs). */
export async function mapState(page: Page, name?: string): Promise<MapState> {
  return page.evaluate((name) => {
    const map = document.querySelector('[data-map-engine="leaflet"]') as HTMLElement | null
    const header = document.querySelector('header')?.getBoundingClientRect().bottom || 0
    if (!map)
      return {
        map: false,
        mapTop: 0,
        mapBottom: 0,
        headerBottom: header,
        innerHeight: window.innerHeight,
        popupText: '',
        popupInMap: null,
        popupInViewport: null,
        popupClearOfZoom: null,
        markerInside: false,
        zoom: null,
      }
    const r = map.getBoundingClientRect()
    const inside = (b: DOMRect) =>
      b.width > 0 &&
      b.top >= r.top - 1 &&
      b.bottom <= r.bottom + 1 &&
      b.left >= r.left - 1 &&
      b.right <= r.right + 1
    const popup = map.querySelector('.leaflet-popup')
    const marker = name
      ? [...map.querySelectorAll('.leaflet-marker-icon')].find(
          (m) => m.getAttribute('title') === name
        )
      : null
    const wrapper = popup?.querySelector('.leaflet-popup-content-wrapper') as HTMLElement | null
    const zoomEl = map.querySelector('.leaflet-control-zoom')?.getBoundingClientRect()
    const tile = (
      map.querySelector('.leaflet-tile-container img') as HTMLImageElement | null
    )?.src.match(/\/(\d+)\/\d+\/\d+\.png/)
    return {
      map: true,
      mapTop: r.top,
      mapBottom: r.bottom,
      headerBottom: header,
      innerHeight: window.innerHeight,
      popupText: (map.querySelector('.leaflet-popup-content')?.textContent || '')
        .replace(/\s+/g, ' ')
        .slice(0, 120),
      popupInMap: popup ? inside(popup.getBoundingClientRect()) : null,
      popupInViewport: popup
        ? (() => {
            const b = popup.getBoundingClientRect()
            return (
              b.top >= header &&
              b.bottom <= window.innerHeight &&
              b.left >= 0 &&
              b.right <= window.innerWidth
            )
          })()
        : null,
      popupClearOfZoom: wrapper
        ? (() => {
            const b = wrapper.getBoundingClientRect()
            return (
              !zoomEl || b.left >= zoomEl.right || b.top >= zoomEl.bottom || b.bottom <= zoomEl.top
            )
          })()
        : null,
      markerInside: marker ? inside(marker.getBoundingClientRect()) : false,
      zoom: tile ? Number(tile[1]) : null,
    }
  }, name)
}

export const mapButtonNames = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('button[aria-label^="Show "][aria-label$=" on map"]')].map((b) =>
      (b.getAttribute('aria-label') || '').replace(/^Show /, '').replace(/ on map$/, '')
    )
  )

export const markerTitles = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-map-engine="leaflet"] .leaflet-marker-icon[title]')].map(
      (m) => m.getAttribute('title') || ''
    )
  )

export async function pressMap(page: Page, name: string) {
  const b = page
    .locator(`button[aria-label="${`Show ${name} on map`.replace(/"/g, '\\"')}"]`)
    .first()
  await b.scrollIntoViewIfNeeded()
  await b.click()
  await page.waitForTimeout(1800)
}

export async function waitForMap(page: Page) {
  await page.waitForSelector('[data-map-engine="leaflet"] .leaflet-marker-icon', {
    timeout: 30_000,
  })
  await page.waitForTimeout(1200)
}

/** "Map shows X of N matching resources." */
export async function captionNumbers(page: Page): Promise<{ shown: number; total: number } | null> {
  const t = await page
    .getByText(/Map shows [\d,]+ of [\d,]+ matching resources/)
    .first()
    .innerText()
    .catch(() => '')
  const m = t.match(/Map shows ([\d,]+) of ([\d,]+)/)
  return m ? { shown: Number(m[1].replace(/,/g, '')), total: Number(m[2].replace(/,/g, '')) } : null
}
