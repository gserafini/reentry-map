/**
 * Analytics Batch API - Accepts events and processes asynchronously
 *
 * Performance: Returns 202 Accepted immediately (<50ms)
 * Processing happens AFTER response is sent
 *
 * Limits (B099): 64 KB body, 50 events per batch, 4,000-character properties,
 * one INSERT per table per batch, and the middleware's per-client rate limits.
 * Authentication: None required (public endpoint)
 */

import { NextRequest, NextResponse } from 'next/server'
import type { AnalyticsEventSchema as AnalyticsEvent } from '@/lib/analytics/schemas'
import { analyticsEventBatchSchema } from '@/lib/analytics/schemas'
import { sql } from '@/lib/db/client'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth/config'

export const maxDuration = 1 // Max 1 second (forces fast return)

const MAX_BODY_BYTES = 64 * 1024

/** Read the body with a hard byte cap; null when it is larger. */
async function readBodyWithLimit(request: NextRequest, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) return null
  const reader = request.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  let bytes = 0
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) break
    bytes += chunk.value.byteLength
    if (bytes > maxBytes) {
      await reader.cancel()
      return null
    }
    text += decoder.decode(chunk.value, { stream: true })
  }
  return text + decoder.decode()
}

// Enriched event with server-side data
interface EnrichedAnalyticsEvent extends AnalyticsEvent {
  server_timestamp: string
  country: string | null
  city: string | null
  region: string | null
  ip_address: null // Privacy: we don't store IPs
}

export async function POST(request: NextRequest) {
  try {
    const body = await readBodyWithLimit(request, MAX_BODY_BYTES)
    if (body === null) {
      return NextResponse.json({ status: 'payload_too_large' }, { status: 413 })
    }
    let rawEvents: unknown
    try {
      rawEvents = JSON.parse(body)
    } catch {
      // Malformed JSON never breaks the page; it is simply not recorded.
      return NextResponse.json({ status: 'error' }, { status: 202 })
    }

    // Validate events with Zod schema
    const validationResult = analyticsEventBatchSchema.safeParse(rawEvents)

    if (!validationResult.success) {
      // Log validation errors and return 400 to help debug client issues
      console.error('Analytics validation error:', validationResult.error.format())
      return NextResponse.json(
        { status: 'validation_error', errors: validationResult.error.issues },
        { status: 400 }
      )
    }

    const session = await getServerSession(authOptions)
    const events: AnalyticsEvent[] = validationResult.data.map((event) => ({
      ...event,
      user_id: session?.user?.id || null,
      is_admin: session?.user?.isAdmin === true,
    }))

    // IMMEDIATELY return 202 Accepted (don't wait for processing)
    const response = NextResponse.json(
      { status: 'accepted', count: events.length },
      { status: 202 }
    )

    // Process events asynchronously (doesn't block response)
    // Note: This continues after response is sent
    processEventsAsync(events, request).catch((error) => {
      console.error('Analytics processing error:', error)
      // Optional: Send to error tracking (Sentry, etc.)
    })

    return response
  } catch (_error) {
    // Even if parsing fails, return success (don't break user experience)
    return NextResponse.json({ status: 'error' }, { status: 202 })
  }
}

/**
 * Process events in background
 * This runs AFTER the HTTP response is sent
 */
async function processEventsAsync(events: AnalyticsEvent[], request: NextRequest): Promise<void> {
  // Get IP-based geolocation from headers (privacy-safe)
  const country = (request as NextRequest & { geo?: { country?: string } }).geo?.country || null
  const city = (request as NextRequest & { geo?: { city?: string } }).geo?.city || null
  const region = (request as NextRequest & { geo?: { region?: string } }).geo?.region || null

  // Enrich events with server-side data
  const enrichedEvents: EnrichedAnalyticsEvent[] = events.map((event) => ({
    ...event,
    server_timestamp: new Date().toISOString(),
    country,
    city,
    region,
    is_admin: event.is_admin || false, // Default to false if not provided
    // Don't store full IP address for privacy
    ip_address: null,
  }))

  // Route events to appropriate tables based on event type
  await Promise.all([
    processPageViewEvents(enrichedEvents),
    processSearchEvents(enrichedEvents),
    processResourceEvents(enrichedEvents),
    processMapEvents(enrichedEvents),
    processFeatureEvents(enrichedEvents),
    processPerformanceEvents(enrichedEvents),
  ])

  // Update session metadata
  await updateSessionMetadata(enrichedEvents)
}

type Row = Record<string, string | number | boolean | null>
type Insert = (rows: Row[], columns: string[]) => Promise<unknown>

// One multi-row INSERT per event type per batch (B099). Table names stay literal in
// the SQL; sessions never change owner once created.
const INSERTS: Record<string, Insert> = {
  analytics_page_views: (rows, columns) =>
    sql`INSERT INTO analytics_page_views ${sql(rows, columns)}`,
  analytics_search_events: (rows, columns) =>
    sql`INSERT INTO analytics_search_events ${sql(rows, columns)}`,
  analytics_resource_events: (rows, columns) =>
    sql`INSERT INTO analytics_resource_events ${sql(rows, columns)}`,
  analytics_map_events: (rows, columns) =>
    sql`INSERT INTO analytics_map_events ${sql(rows, columns)}`,
  analytics_feature_events: (rows, columns) =>
    sql`INSERT INTO analytics_feature_events ${sql(rows, columns)}`,
  analytics_performance_events: (rows, columns) =>
    sql`INSERT INTO analytics_performance_events ${sql(rows, columns)}`,
  analytics_sessions: (rows, columns) =>
    sql`INSERT INTO analytics_sessions ${sql(rows, columns)} ON CONFLICT (session_id) DO NOTHING`,
}

async function insertRows(table: keyof typeof INSERTS, rows: Row[]) {
  if (rows.length === 0) return
  await INSERTS[table](rows, Object.keys(rows[0]))
}

function baseColumns(e: EnrichedAnalyticsEvent) {
  return {
    session_id: e.session_id ?? null,
    user_id: e.user_id ?? null,
    anonymous_id: e.anonymous_id ?? null,
    is_admin: e.is_admin ?? false,
  }
}

async function processPageViewEvents(events: EnrichedAnalyticsEvent[]) {
  const rows = events
    .filter((e) => e.event === 'page_view')
    .map((e) => ({
      ...baseColumns(e),
      page_path: e.page_path ?? null,
      page_title: (e.properties?.page_title as string) ?? null,
      referrer: e.referrer ?? null,
      viewport_width: e.viewport?.width ?? null,
      viewport_height: e.viewport?.height ?? null,
      load_time_ms: (e.properties?.load_time_ms as number) ?? null,
      timestamp: e.timestamp ?? null,
    }))
  await insertRows('analytics_page_views', rows)
}

async function processSearchEvents(events: EnrichedAnalyticsEvent[]) {
  const rows = events
    .filter((e) => e.event === 'search')
    .map((e) => {
      const props = e.properties
      return {
        ...baseColumns(e),
        search_query: (props?.query as string) ?? null,
        filters: props?.filters ? JSON.stringify(props.filters) : null,
        results_count: (props?.results_count as number) ?? null,
        first_click_position: (props?.first_click_position as number) ?? null,
        time_to_first_click_seconds: (props?.time_to_first_click_seconds as number) ?? null,
        refinement_count: (props?.refinement_count as number) ?? 0,
        timestamp: e.timestamp ?? null,
      }
    })
  await insertRows('analytics_search_events', rows)
}

const RESOURCE_EVENTS = [
  'resource_view',
  'resource_click_call',
  'resource_click_directions',
  'resource_click_website',
  'resource_favorite_add',
  'resource_favorite_remove',
]

async function processResourceEvents(events: EnrichedAnalyticsEvent[]) {
  const rows = events
    .filter((e) => RESOURCE_EVENTS.includes(e.event))
    .map((e) => {
      const props = e.properties
      return {
        ...baseColumns(e),
        resource_id: (props?.resource_id as string) ?? null,
        event_type: e.event.replace('resource_', ''),
        time_spent_seconds: (props?.time_spent_seconds as number) ?? null,
        scroll_depth_percent: (props?.scroll_depth_percent as number) ?? null,
        source: (props?.source as string) ?? null,
        metadata: props?.metadata ? JSON.stringify(props.metadata) : null,
        timestamp: e.timestamp ?? null,
      }
    })
  await insertRows('analytics_resource_events', rows)
}

async function processMapEvents(events: EnrichedAnalyticsEvent[]) {
  const rows = events
    .filter((e) => ['map_move', 'map_zoom', 'map_marker_click'].includes(e.event))
    .map((e) => ({
      ...baseColumns(e),
      event_type: e.event.replace('map_', ''),
      center_lat: (e.properties?.center_lat as number) ?? null,
      center_lng: (e.properties?.center_lng as number) ?? null,
      zoom_level: (e.properties?.zoom_level as number) ?? null,
      visible_markers: (e.properties?.visible_markers as number) ?? null,
      timestamp: e.timestamp ?? null,
    }))
  await insertRows('analytics_map_events', rows)
}

async function processFeatureEvents(events: EnrichedAnalyticsEvent[]) {
  const rows = events
    .filter((e) => e.event.startsWith('feature_'))
    .map((e) => ({
      ...baseColumns(e),
      feature_name: e.event.replace('feature_', ''),
      event_type: (e.properties?.event_type as string) ?? 'use',
      metadata: e.properties ? JSON.stringify(e.properties) : null,
      timestamp: e.timestamp ?? null,
    }))
  await insertRows('analytics_feature_events', rows)
}

async function processPerformanceEvents(events: EnrichedAnalyticsEvent[]) {
  const rows = events
    .filter((e) => ['performance', 'error'].includes(e.event))
    .map((e) => ({
      ...baseColumns(e),
      event_type: e.event ?? null,
      page_path: e.page_path ?? null,
      metric_name: (e.properties?.metric_name as string) ?? null,
      metric_value: (e.properties?.metric_value as number) ?? null,
      error_message: (e.properties?.error_message as string) ?? null,
      error_stack: (e.properties?.error_stack as string) ?? null,
      timestamp: e.timestamp ?? null,
    }))
  await insertRows('analytics_performance_events', rows)
}

async function updateSessionMetadata(events: EnrichedAnalyticsEvent[]) {
  // First event of each session in this batch; existing sessions are left as they are.
  const sessions = new Map<string, Row>()
  for (const event of events) {
    const sessionId = event.session_id || ''
    if (!sessionId || sessions.has(sessionId)) continue
    sessions.set(sessionId, {
      session_id: sessionId,
      user_id: event.user_id ?? null,
      anonymous_id: event.anonymous_id ?? null,
      is_admin: event.is_admin ?? false,
      device_type: event.device?.type ?? null,
      browser: event.device?.browser ?? null,
      os: event.device?.os ?? null,
      city: event.city ?? null,
      state: event.region ?? null,
      country: event.country ?? null,
      started_at: event.timestamp ?? null,
      referrer: event.referrer ?? null,
    })
  }
  await insertRows('analytics_sessions', [...sessions.values()])
}
