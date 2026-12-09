/**
 * GET /data/listings/{id}.json and /data/listings/{id}.md
 * One listing's public facts in a few KB, for AI agents and other programs (I059).
 * Linked from each listing page (<link rel="alternate">) and from /llms.txt.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getResourceById } from '@/lib/api/resources'
import { buildPublicListing, publicListingMarkdown } from '@/lib/public-data/listing'

const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(json|md)$/i
const HEADERS = {
  'Cache-Control': 'public, max-age=300, s-maxage=3600',
  'Access-Control-Allow-Origin': '*',
  'X-Robots-Tag': 'noindex',
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ file: string }> }
) {
  const { file } = await params
  const match = file.match(FILE)
  if (!match) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const [, id, format] = match
  const { data: resource } = await getResourceById(id.toLowerCase())
  if (!resource || resource.status !== 'active') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  const listing = buildPublicListing(resource)
  if (format.toLowerCase() === 'md') {
    return new NextResponse(publicListingMarkdown(listing), {
      headers: { ...HEADERS, 'Content-Type': 'text/markdown; charset=utf-8' },
    })
  }
  return NextResponse.json(listing, { headers: HEADERS })
}
