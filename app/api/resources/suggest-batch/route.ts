import { NextRequest, NextResponse } from 'next/server'
import { checkAdminAuth } from '@/lib/utils/admin-auth'
import { sql } from '@/lib/db/client'
import { VerificationAgent } from '@/lib/ai-agents/verification-agent'
import { getAISystemStatus } from '@/lib/api/settings'
import { safeHttpUrl } from '@/lib/utils/safe-url'
import type { ResourceSuggestion } from '@/lib/types/database'
import {
  buildNonPhysicalCoverageKey,
  getCanonicalOrganizationName,
} from '@/lib/utils/deduplication'
import {
  hasPlausibleStreetAddress,
  normalizeAddressType,
  normalizeServiceArea,
  requiresServiceArea,
  requiresStreetAddress,
} from '@/lib/utils/resource-location'

interface BatchResourceInput {
  name?: string
  address?: string
  address_type?: string
  service_area?: unknown
  city?: string
  state?: string
  zip?: string
  zip_code?: string
  phone?: string
  email?: string
  website?: string
  description?: string
  hours?: string
  services_offered?: string[]
  services?: string[]
  eligibility_requirements?: string
  eligibility_criteria?: string
  required_documents?: string[]
  fees?: string
  languages?: string[]
  accessibility_features?: string[]
  accessibility?: string[]
  primary_category?: string
  category?: string
  categories?: string[]
  tags?: string[]
  latitude?: number
  longitude?: number
  discovered_via?: string
  discovery_notes?: string
}

type CoverageCandidateRow = {
  id: string
  name: string
  address: string | null
  city: string | null
  state: string | null
  address_type: string | null
  service_area: unknown
  org_name?: string | null
}

function findMatchingCoverageCandidate(
  candidates: CoverageCandidateRow[],
  resource: {
    name: string
    city?: string | null
    state?: string | null
    addressType: string
    serviceArea: unknown
  }
): CoverageCandidateRow | null {
  const targetCoverageKey = buildNonPhysicalCoverageKey({
    name: resource.name,
    city: resource.city,
    state: resource.state,
    addressType: resource.addressType,
    serviceArea: resource.serviceArea,
  })

  return (
    candidates.find(
      (candidate) =>
        buildNonPhysicalCoverageKey({
          name: candidate.name,
          org_name: candidate.org_name,
          city: candidate.city,
          state: candidate.state,
          address_type: candidate.address_type,
          service_area: candidate.service_area,
        }) === targetCoverageKey
    ) || null
  )
}

/**
 * POST /api/resources/suggest-batch
 *
 * Public API for AI agents to submit multiple resource suggestions efficiently.
 * Now includes autonomous verification with auto-approval for high-quality submissions.
 *
 * Flow:
 * 1. Create resource_suggestion entry
 * 2. Run Verification Agent (Level 1-3 checks)
 * 3. Auto-approve (87%), flag for human (8%), or auto-reject (5%)
 * 4. Return detailed per-resource verification results
 *
 * Optimized for:
 * - Claude Code, Claude Web, and other AI agents
 * - Batch submissions (1-100 resources at once)
 * - Full provenance tracking
 * - Autonomous quality assurance
 * - Adversarial verification
 */
let activeTrustedBatches = 0
const MAX_ACTIVE_TRUSTED_BATCHES = 2

export async function POST(request: NextRequest) {
  let trusted = false
  let reserved = false
  try {
    let rawBody: unknown
    try {
      rawBody = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
    }
    if (!rawBody || typeof rawBody !== 'object') {
      return NextResponse.json({ error: 'Invalid batch' }, { status: 400 })
    }
    const body = rawBody as {
      resources: unknown[]
      submitter?: string
      notes?: string
    }

    const { resources, submitter = 'ai_agent', notes } = body
    const auth = await checkAdminAuth(request)
    trusted = auth.isAuthorized

    if (!Array.isArray(resources) || resources.length === 0) {
      return NextResponse.json({ error: 'Resources must be a non-empty array' }, { status: 400 })
    }

    if (resources.length > 100) {
      return NextResponse.json({ error: 'Maximum 100 resources per batch' }, { status: 400 })
    }

    if (trusted) {
      if (activeTrustedBatches >= MAX_ACTIVE_TRUSTED_BATCHES) {
        return NextResponse.json(
          { error: 'Verification capacity is busy. Please retry shortly.' },
          { status: 429, headers: { 'Retry-After': '30' } }
        )
      }
      activeTrustedBatches++
      reserved = true
    }

    const results = {
      submitted: 0,
      skipped_duplicates: 0,
      errors: 0,
      auto_approved: 0,
      flagged_for_human: 0,
      auto_rejected: 0,
      error_details: [] as string[],
      verification_results: [] as Array<{
        name: string
        status: 'submitted' | 'auto_approved' | 'flagged' | 'rejected' | 'duplicate' | 'error'
        resource_id?: string
        suggestion_id?: string
        verification_score?: number
        decision_reason?: string
        error?: string
      }>,
    }

    // Check AI system status
    const aiStatus = await getAISystemStatus()
    const verificationEnabled = trusted && aiStatus.isVerificationActive

    // Initialize Verification Agent (only if enabled)
    const verificationAgent = verificationEnabled ? new VerificationAgent() : null

    // Process each resource
    for (const resource of resources) {
      try {
        // Extract resource data
        const r = resource as BatchResourceInput
        const name = r.name?.trim() || ''
        const address = r.address?.trim() || null
        const city = r.city?.trim()
        const state = r.state?.trim()
        const addressType = normalizeAddressType(r.address_type)
        const serviceArea = normalizeServiceArea(r.service_area)

        // Validate required fields
        if (!name || !city || !state) {
          console.error('Missing required fields:', { name, city, state })
          results.errors++
          results.error_details.push(
            `${name || 'Unknown resource'}: missing required fields (name, city, state)`
          )
          continue
        }

        const rawWebsite = typeof r.website === 'string' ? r.website.trim() : ''
        const website = rawWebsite ? safeHttpUrl(rawWebsite) : null
        if (rawWebsite && !website) {
          results.errors++
          results.error_details.push(`${name}: website must be an http(s) URL`)
          results.verification_results.push({
            name,
            status: 'error',
            error: 'website must be an http(s) URL',
          })
          continue
        }

        if (
          requiresStreetAddress(addressType) &&
          !hasPlausibleStreetAddress(address, city, state)
        ) {
          console.error('Missing required street-level address:', { name, addressType, address })
          results.errors++
          results.error_details.push(`${name}: physical resources require a street-level address`)
          continue
        }

        if (requiresServiceArea(addressType) && !serviceArea) {
          console.error('Missing required service_area:', { name, addressType })
          results.errors++
          results.error_details.push(
            `${name}: ${addressType} resources require a valid service_area`
          )
          continue
        }

        // Check for existing resource (avoid suggesting duplicates)
        let existingResource: CoverageCandidateRow | null = null

        if (addressType === 'physical' && address) {
          const physicalResourceRows = await sql<CoverageCandidateRow[]>`
            SELECT id, name, address, city, state, NULL::text AS address_type, NULL::jsonb AS service_area, NULL::text AS org_name
            FROM resources
            WHERE LOWER(name) = LOWER(${name})
              AND LOWER(address) = LOWER(${address})
              AND city = ${city}
              AND state = ${state}
            LIMIT 1
          `

          existingResource = physicalResourceRows[0] || null
        } else {
          const nonPhysicalResourceRows = await sql<CoverageCandidateRow[]>`
            SELECT id, name, address, city, state, address_type, service_area, org_name
            FROM resources
            WHERE LOWER(COALESCE(org_name, name)) = LOWER(${getCanonicalOrganizationName({ name })})
              AND LOWER(COALESCE(city, '')) = LOWER(${city})
              AND LOWER(COALESCE(state, '')) = LOWER(${state})
              AND LOWER(COALESCE(address_type, 'physical')) = LOWER(${addressType})
              AND status = 'active'
          `

          existingResource = findMatchingCoverageCandidate(nonPhysicalResourceRows, {
            name,
            city,
            state,
            addressType,
            serviceArea,
          })
        }

        if (existingResource) {
          results.skipped_duplicates++
          results.verification_results.push({
            name,
            status: 'duplicate',
            decision_reason: 'Already exists in resources',
          })
          continue
        }

        // Check for existing pending suggestion
        let existingSuggestion: CoverageCandidateRow | null = null

        if (addressType === 'physical' && address) {
          const physicalSuggestionRows = await sql<CoverageCandidateRow[]>`
            SELECT id, name, address, city, state, NULL::text AS address_type, NULL::jsonb AS service_area, NULL::text AS org_name
            FROM resource_suggestions
            WHERE LOWER(name) = LOWER(${name})
              AND LOWER(address) = LOWER(${address})
              AND status = 'pending'
            LIMIT 1
          `

          existingSuggestion = physicalSuggestionRows[0] || null
        } else {
          const nonPhysicalSuggestionRows = await sql<CoverageCandidateRow[]>`
            SELECT id, name, address, city, state, address_type, service_area, NULL::text AS org_name
            FROM resource_suggestions
            WHERE LOWER(name) = LOWER(${name})
              AND LOWER(COALESCE(city, '')) = LOWER(${city})
              AND LOWER(COALESCE(state, '')) = LOWER(${state})
              AND status = 'pending'
              AND LOWER(COALESCE(address_type, 'physical')) = LOWER(${addressType})
          `

          existingSuggestion = findMatchingCoverageCandidate(nonPhysicalSuggestionRows, {
            name,
            city,
            state,
            addressType,
            serviceArea,
          })
        }

        if (existingSuggestion) {
          results.skipped_duplicates++
          results.verification_results.push({
            name,
            status: 'duplicate',
            decision_reason: 'Already exists in pending suggestions',
          })
          continue
        }

        // Create suggestion with FULL resource data (expanded schema)
        // Set suggested_by to NULL for public API submissions (bypasses RLS auth requirement)
        let suggestion: Record<string, unknown>
        try {
          const reasonText = `Submitted by ${submitter}${notes ? `: ${notes}` : ''}`
          const insertResult = await sql`
            INSERT INTO resource_suggestions (
              suggested_by, name, address, address_type, service_area, city, state, zip, phone, website, email,
              description, latitude, longitude, primary_category, category,
              categories, tags, hours, services_offered, eligibility_requirements,
              languages, accessibility_features,
              discovered_via, discovery_notes, reason, status
            ) VALUES (
              ${null},
              ${name},
              ${address},
              ${addressType},
              ${serviceArea ? JSON.stringify(serviceArea) : null}::jsonb,
              ${city},
              ${state},
              ${r.zip || r.zip_code || null},
              ${r.phone || null},
              ${website},
              ${r.email || null},
              ${r.description || null},
              ${r.latitude || null},
              ${r.longitude || null},
              ${(r.primary_category || r.category || 'general-support').replace(/_/g, '-')},
              ${(r.primary_category || r.category || 'general-support').replace(/_/g, '-')},
              ${r.categories || null},
              ${r.tags || null},
              ${r.hours ? JSON.stringify(r.hours) : null}::jsonb,
              ${r.services || r.services_offered || null},
              ${r.eligibility_criteria || r.eligibility_requirements || null},
              ${r.languages || null},
              ${r.accessibility || r.accessibility_features || null},
              ${r.discovered_via || null},
              ${r.discovery_notes || null},
              ${reasonText},
              ${'pending'}
            )
            RETURNING *
          `

          if (insertResult.length === 0) {
            throw new Error('Insert returned no rows')
          }
          suggestion = insertResult[0] as Record<string, unknown>
        } catch (insertError) {
          const errorMessage =
            trusted && insertError instanceof Error
              ? insertError.message
              : 'Unable to save suggestion'
          console.error('Error creating suggestion:', insertError)
          results.errors++
          results.error_details.push(`${r.name}: ${errorMessage}`)
          results.verification_results.push({
            name,
            status: 'error',
            error: errorMessage,
          })
          continue
        }

        results.submitted++

        // ====================================================================
        // AUTONOMOUS VERIFICATION
        // ====================================================================

        const suggestionId = suggestion.id as string

        // Skip verification if AI systems are disabled
        if (!verificationEnabled || !verificationAgent) {
          results.flagged_for_human++
          results.verification_results.push({
            name,
            status: 'flagged',
            suggestion_id: suggestionId,
            decision_reason: trusted
              ? 'AI verification is currently disabled. Submission is pending manual admin review.'
              : 'Public submissions are pending manual admin review. Automatic verification requires administrator authentication.',
          })
          continue
        }

        try {
          // Run verification
          const verificationResult = await verificationAgent.verify(
            suggestion as unknown as ResourceSuggestion,
            'initial'
          )

          // Log verification to database
          await verificationAgent.logVerification(
            suggestionId,
            null, // No resource_id yet
            'initial',
            verificationResult
          )

          // Process verification decision
          if (verificationResult.decision === 'auto_approve') {
            // Auto-approve: Create resource immediately
            const resourceId = await verificationAgent.autoApprove(
              suggestion as unknown as ResourceSuggestion
            )
            results.auto_approved++

            results.verification_results.push({
              name,
              status: 'auto_approved',
              resource_id: resourceId,
              suggestion_id: suggestionId,
              verification_score: verificationResult.overall_score,
              decision_reason: verificationResult.decision_reason,
            })
          } else if (verificationResult.decision === 'flag_for_human') {
            // Flag for human: Keep as pending with admin notes
            await verificationAgent.flagForHuman(
              suggestion as unknown as ResourceSuggestion,
              verificationResult.decision_reason
            )
            results.flagged_for_human++

            results.verification_results.push({
              name,
              status: 'flagged',
              suggestion_id: suggestionId,
              verification_score: verificationResult.overall_score,
              decision_reason: verificationResult.decision_reason,
            })
          } else {
            // Auto-reject: Mark as rejected
            await verificationAgent.autoReject(
              suggestion as unknown as ResourceSuggestion,
              verificationResult.decision_reason
            )
            results.auto_rejected++

            results.verification_results.push({
              name,
              status: 'rejected',
              suggestion_id: suggestionId,
              verification_score: verificationResult.overall_score,
              decision_reason: verificationResult.decision_reason,
            })
          }
        } catch (verificationError) {
          // Verification failed - keep as pending for human review
          console.error('Verification failed:', verificationError)
          results.flagged_for_human++

          results.verification_results.push({
            name,
            status: 'flagged',
            suggestion_id: suggestionId,
            decision_reason: `Verification error: ${verificationError instanceof Error ? verificationError.message : 'Unknown error'}`,
          })
        }
      } catch (error) {
        console.error('Error processing resource:', error)
        results.errors++
        const resourceName = (resource as BatchResourceInput)?.name || 'Unknown resource'
        results.error_details.push(
          `${resourceName}: ${trusted && error instanceof Error ? error.message : 'Unable to process suggestion'}`
        )
      }
    }

    return NextResponse.json({
      success: true,
      message: verificationEnabled
        ? `Processed ${results.submitted} resources: ${results.auto_approved} auto-approved, ${results.flagged_for_human} flagged for review, ${results.auto_rejected} rejected`
        : `Processed ${results.submitted} resources: all pending manual review`,
      ai_systems: {
        verification_enabled: verificationEnabled,
        status: verificationEnabled
          ? 'Ready for autonomous verification'
          : trusted
            ? 'AI systems currently disabled - all submissions require manual review'
            : 'Public submissions require manual review',
      },
      stats: {
        total_received: resources.length,
        submitted: results.submitted,
        auto_approved: results.auto_approved,
        flagged_for_human: results.flagged_for_human,
        auto_rejected: results.auto_rejected,
        skipped_duplicates: results.skipped_duplicates,
        errors: results.errors,
      },
      error_details: results.errors > 0 ? results.error_details : undefined,
      verification_results: results.verification_results,
      next_steps: verificationEnabled
        ? results.auto_approved > 0
          ? `${results.auto_approved} resources auto-approved and published. ${results.flagged_for_human} resources flagged for human review in admin panel.`
          : 'All resources flagged for human review in admin panel.'
        : trusted
          ? 'AI verification is currently disabled. All submissions are pending manual admin review.'
          : 'Public submissions are pending manual admin review.',
    })
  } catch (error) {
    console.error('Error in batch suggest:', error)
    return NextResponse.json(
      {
        error: 'Failed to submit suggestions',
        message: trusted && error instanceof Error ? error.message : 'Unable to process batch',
      },
      { status: 500 }
    )
  } finally {
    if (reserved) activeTrustedBatches--
  }
}
