'use client'

import React from 'react'
import Link from 'next/link'
import {
  Box,
  Typography,
  Chip,
  Button,
  Card,
  CardContent,
  Stack,
  Rating,
  List,
  ListItem,
  ListItemText,
  Link as MuiLink,
  Tooltip,
} from '@mui/material'
import {
  Phone as PhoneIcon,
  Language as WebsiteIcon,
  Email as EmailIcon,
  Directions as DirectionsIcon,
  Schedule as ScheduleIcon,
  CheckCircle as CheckCircleIcon,
  LocationOn as LocationOnIcon,
  Edit as EditIcon,
  Map as MapIcon,
} from '@mui/icons-material'
import type { Resource, ResourceCategory } from '@/lib/types/database'
import { SingleResourceMap } from '@/components/map'
import { getCategoryIcon, getCategoryColor, getCategoryTextColor } from '@/lib/utils/category-icons'
import { getCategoryLabel } from '@/lib/utils/categories'
import { FavoriteButton } from '@/components/user/FavoriteButton'
import { RatingStars } from '@/components/user/RatingStars'
import { ReviewsList } from '@/components/user/ReviewsList'
import { ReviewForm } from '@/components/user/ReviewForm'
import { ReportProblemModal } from '@/components/user/ReportProblemModal'
import { AdminResourceMetadata } from '@/components/admin/AdminResourceMetadata'
import { AIVerifiedBadge } from '@/components/resources/AIVerifiedBadge'
import { useState, useEffect } from 'react'
import { Flag as FlagIcon } from '@mui/icons-material'
import { useAuth } from '@/lib/hooks/useAuth'
import { checkCurrentUserIsAdmin } from '@/lib/utils/admin'
import {
  generateCategoryInCityUrl,
  generateTagInCityUrl,
  generateNationalTagUrl,
} from '@/lib/utils/urls'
import { recordSearchContact } from '@/lib/analytics/search-journey'
import { analytics } from '@/lib/analytics/queue'
import { buildListingPageSchema } from '@/lib/seo/resource-schema'
import { serializeJsonLd } from '@/lib/utils/structured-data'
import { safeHttpUrl } from '@/lib/utils/safe-url'
import {
  getResourceServiceArea,
  getServiceAreaHeading,
  getServiceAreaSummary,
  shouldShowDirectionsForResource,
} from '@/lib/utils/resource-location'

interface ResourceDetailProps {
  resource: Resource
  /** Matched service-area label and any parts the map cannot draw (from the server). */
  serviceAreaMap?: { label: string; unresolved: string[] } | null
}

function formatReviewDate(value?: string | null, timezone = 'UTC'): string | null {
  if (!value) return null

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null

  const options: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: timezone,
  }

  try {
    return date.toLocaleDateString('en-US', options)
  } catch {
    return date.toLocaleDateString('en-US', { ...options, timeZone: 'UTC' })
  }
}

function getWebsiteLabel(website: string): string {
  try {
    return new URL(website).hostname.replace(/^www\./, '')
  } catch {
    return website
  }
}

type ResourceWithLocationMetadata = Resource & {
  addressType?: string | null
  address_type?: string | null
  serviceArea?: unknown
  service_area?: unknown
}

/**
 * A free static preview (our own OpenStreetMap rendering) shows the building or the
 * service area. The interactive Google map bills per load, so it loads only when the
 * visitor asks for it (Gabriel, 2026-12-09: no billable API spend).
 */
function ListingMap({ resource, physical }: { resource: Resource; physical: boolean }) {
  const [interactive, setInteractive] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const frameSx = {
    position: 'relative',
    height: { xs: 260, md: 300 },
    overflow: 'hidden',
    borderRadius: 2,
    border: 1,
    borderColor: 'divider',
    bgcolor: 'grey.100',
  } as const

  if (interactive) {
    return (
      <Box id="resource-location-map" sx={frameSx}>
        <SingleResourceMap resource={resource} height="100%" showInfo={false} />
      </Box>
    )
  }

  const version = encodeURIComponent(String(resource.updated_at || ''))
  const alt = physical
    ? `Street map of ${[resource.address, resource.city].filter(Boolean).join(', ')}`
    : `Map of the service area for ${resource.name}`
  return (
    <Box id="resource-location-map" sx={frameSx}>
      {previewFailed ? (
        <Box
          sx={{
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            px: 2,
            textAlign: 'center',
            color: 'text.secondary',
          }}
        >
          <Typography variant="body2">Map preview unavailable.</Typography>
        </Box>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- our own cached PNG endpoint
        <img
          src={`/api/resources/${resource.id}/map-image?v=${version}`}
          alt={alt}
          loading="lazy"
          width={400}
          height={300}
          onError={() => setPreviewFailed(true)}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      )}
      {!previewFailed && (
        <Typography
          component="span"
          sx={{
            position: 'absolute',
            left: 0,
            bottom: 0,
            px: 0.75,
            py: 0.25,
            fontSize: '0.7rem',
            bgcolor: 'rgba(255,255,255,0.85)',
            color: 'text.secondary',
            borderTopRightRadius: 6,
          }}
        >
          © OpenStreetMap contributors
        </Typography>
      )}
      <Button
        variant="contained"
        size="small"
        startIcon={<MapIcon />}
        onClick={() => setInteractive(true)}
        sx={{ position: 'absolute', right: 8, bottom: 8, minHeight: 36, textTransform: 'none' }}
      >
        Explore map
      </Button>
    </Box>
  )
}

const cardSx = { borderRadius: 2 } as const
const sectionTitleSx = { fontSize: '1.125rem', fontWeight: 600, mb: 1.5 } as const

export function ResourceDetail({ resource, serviceAreaMap = null }: ResourceDetailProps) {
  const [descriptionExpanded, setDescriptionExpanded] = useState(false)
  const [showReviewForm, setShowReviewForm] = useState(false)
  const [showReportModal, setShowReportModal] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)
  const { user } = useAuth()
  const resourceWithLocationMetadata = resource as ResourceWithLocationMetadata
  const serviceAreaHeading = getServiceAreaHeading(resourceWithLocationMetadata)
  const serviceAreaSummary = getServiceAreaSummary(resourceWithLocationMetadata)
  const serviceArea = getResourceServiceArea(resourceWithLocationMetadata)
  const showDirections = shouldShowDirectionsForResource(resourceWithLocationMetadata)
  const hasCoordinates = Number.isFinite(resource.latitude) && Number.isFinite(resource.longitude)
  const isNationwide = serviceArea?.type?.toLowerCase() === 'nationwide'
  // A map only helps when it can show a place: the building, or a drawn service area.
  const canShowMap = showDirections
    ? hasCoordinates
    : !isNationwide && (Boolean(serviceArea?.values?.length) || hasCoordinates)
  const reviewedDate =
    formatReviewDate(resource.last_verified_at, resource.timezone || 'UTC') ||
    formatReviewDate(resource.verified_date)
  const weekdayOrder = [
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
    'sunday',
  ]
  const orderedHours = resource.hours
    ? Object.entries(resource.hours as Record<string, string>).sort(([dayA], [dayB]) => {
        const orderA = weekdayOrder.indexOf(dayA.toLowerCase())
        const orderB = weekdayOrder.indexOf(dayB.toLowerCase())
        const rankA = orderA === -1 ? weekdayOrder.length : orderA
        const rankB = orderB === -1 ? weekdayOrder.length : orderB
        return rankA - rankB
      })
    : []
  const fees = resource.fees?.trim()
  const recordRestrictions = resource.record_restrictions?.trim()
  // Recorded languages were never shown (found by the I058 Spanish-speaker agent trial).
  const languages = (
    Array.isArray((resource as { languages?: unknown }).languages)
      ? ((resource as { languages?: unknown[] }).languages as unknown[])
      : []
  )
    .filter(
      (language): language is string => typeof language === 'string' && language.trim() !== ''
    )
    .map((language) => language.trim())
  const requiredDocuments = Array.isArray(resource.required_documents)
    ? resource.required_documents
        .filter(
          (document): document is string => typeof document === 'string' && document.trim() !== ''
        )
        .map((document) => document.trim())
    : []
  const cityLine = [[resource.city, resource.state].filter(Boolean).join(', '), resource.zip || '']
    .filter(Boolean)
    .join(' ')
  const locationLine = showDirections
    ? [resource.address, cityLine].filter(Boolean).join(', ')
    : [serviceAreaHeading, serviceAreaSummary || cityLine].filter(Boolean).join(' · ')
  const isLongDescription = (resource.description?.length ?? 0) > 260
  const clampDescription = isLongDescription && !descriptionExpanded
  const hasServices = Boolean(resource.services_offered && resource.services_offered.length > 0)
  // Grid rows for the main column; the contact/location aside follows the header on phones.
  const mainAreas = ['head', 'details', ...(hasServices ? ['services'] : []), 'meta']
  // Only absolute http(s) links are rendered (B105).
  const website = safeHttpUrl(resource.website)
  const hasSecondaryActions = showDirections || Boolean(website) || Boolean(resource.email)

  // Check admin status
  useEffect(() => {
    async function checkAdmin() {
      if (user) {
        const adminStatus = await checkCurrentUserIsAdmin()
        setIsAdmin(adminStatus)
      } else {
        setIsAdmin(false)
      }
    }
    checkAdmin()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id])

  const getDirectionsUrl = () => {
    // Prefer lat/lng for precision, fall back to full address string
    if (resource.latitude != null && resource.longitude != null) {
      return `https://www.google.com/maps/dir/?api=1&destination=${resource.latitude},${resource.longitude}`
    }
    // Build full address to avoid ambiguity (e.g. "3460 Broadway" alone → NYC instead of Boulder)
    const parts = [resource.address, resource.city, resource.state, resource.zip].filter(Boolean)
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(parts.join(', '))}`
  }

  const handleDirectionsClick = () => {
    recordSearchContact('directions')
    analytics.track('resource_click_directions', {
      resource_id: resource.id,
    })
  }

  const handleCallClick = () => {
    recordSearchContact('call')
    // Track analytics
    analytics.track('resource_click_call', {
      resource_id: resource.id,
    })
  }

  const handleWebsiteClick = () => {
    recordSearchContact('website')
    // Track analytics
    analytics.track('resource_click_website', {
      resource_id: resource.id,
    })
  }

  const handleReviewSuccess = () => {
    setShowReviewForm(false)
    // The ReviewsList component will automatically refresh
  }

  const categoryChip = (category: ResourceCategory, primary: boolean) => {
    const CategoryIcon = getCategoryIcon(category)
    const textColor = getCategoryTextColor(category)
    return (
      <Link
        key={category}
        href={
          resource.city && resource.state
            ? generateCategoryInCityUrl(resource.city, resource.state, category)
            : `/category/${category}`
        }
        style={{ textDecoration: 'none' }}
      >
        <Chip
          icon={<CategoryIcon />}
          label={getCategoryLabel(category)}
          clickable
          size="small"
          sx={{
            bgcolor: getCategoryColor(category),
            color: textColor,
            fontWeight: primary ? 600 : 500,
            px: 0.25,
            '& .MuiChip-icon': { color: textColor, fontSize: '1rem' },
            '&:hover': { bgcolor: getCategoryColor(category), opacity: 0.9 },
          }}
        />
      </Link>
    )
  }

  // Primary category first, then the others, each once.
  const listingCategories = [
    ...new Set([resource.primary_category, ...(resource.categories || [])].filter(Boolean)),
  ] as string[]

  return (
    <Box component="article">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(buildListingPageSchema(resource)) }}
      />

      <Box
        sx={{
          display: 'grid',
          gap: { xs: 2, md: 3 },
          alignItems: 'start',
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) 360px' },
          gridTemplateAreas: {
            xs: mainAreas
              .flatMap((area) => (area === 'head' ? ['head', 'aside'] : [area]))
              .map((area) => `"${area}"`)
              .join(' '),
            md: mainAreas.map((area) => `"${area} aside"`).join(' '),
          },
          gridTemplateRows: {
            md: mainAreas
              .map((_, index) => (index === mainAreas.length - 1 ? '1fr' : 'auto'))
              .join(' '),
          },
        }}
      >
        {/* 1. What this is */}
        <Box component="header" sx={{ gridArea: 'head' }}>
          {/* The category is in the breadcrumb / back link; category links sit at the bottom. */}
          {(resource.reentry_focused === true || resource.ai_last_verified) && (
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1,
                flexWrap: 'wrap',
                mb: 1,
              }}
            >
              {resource.reentry_focused === true && (
                <Chip
                  label="Built for people with records"
                  color="success"
                  variant="outlined"
                  size="small"
                />
              )}
              {resource.ai_last_verified && (
                <AIVerifiedBadge checkedAt={resource.ai_last_verified} />
              )}
            </Box>
          )}
          <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
            <Typography
              variant="h3"
              component="h1"
              sx={{
                flexGrow: 1,
                fontSize: { xs: '1.5rem', md: '2.25rem' },
                fontWeight: { xs: 600, md: 500 },
                lineHeight: 1.2,
                overflowWrap: 'anywhere',
              }}
            >
              {resource.name}
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: { xs: -0.5, md: 0 } }}>
              {isAdmin && (
                <Tooltip title="Edit this resource (admin only)">
                  <Button
                    component={Link}
                    href={`/admin/resources/${resource.id}/edit`}
                    variant="contained"
                    size="small"
                    startIcon={<EditIcon />}
                    color="primary"
                  >
                    Edit
                  </Button>
                </Tooltip>
              )}
              <FavoriteButton resourceId={resource.id} resource={resource} size="large" />
            </Box>
          </Box>
          {locationLine && (
            <Box
              sx={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 0.5,
                mt: 1,
                color: 'text.secondary',
              }}
            >
              <LocationOnIcon fontSize="small" sx={{ mt: '2px' }} aria-hidden="true" />
              <Typography variant="body2" component="p" sx={{ fontSize: '0.95rem' }}>
                {locationLine}
              </Typography>
            </Box>
          )}
          {resource.description && (
            <>
              <Typography
                id="resource-description"
                variant="body1"
                sx={{
                  mt: 1.5,
                  lineHeight: 1.6,
                  color: 'text.primary',
                  maxWidth: '70ch',
                  // Phones: keep long descriptions from pushing the contact actions off screen.
                  ...(clampDescription && {
                    display: { xs: '-webkit-box', md: 'block' },
                    WebkitLineClamp: { xs: 4, md: 'unset' },
                    WebkitBoxOrient: 'vertical',
                    overflow: { xs: 'hidden', md: 'visible' },
                  }),
                }}
              >
                {resource.description}
              </Typography>
              {isLongDescription && (
                <Button
                  size="small"
                  onClick={() => setDescriptionExpanded(!descriptionExpanded)}
                  aria-expanded={descriptionExpanded}
                  aria-controls="resource-description"
                  sx={{ display: { xs: 'inline-flex', md: 'none' }, ml: -1, mt: 0.5 }}
                >
                  {descriptionExpanded ? 'Show less' : 'Read more'}
                </Button>
              )}
            </>
          )}
        </Box>

        {/* 2. How to reach it, and where */}
        <Stack
          component="aside"
          aria-label="Contact and location"
          spacing={2}
          sx={{ gridArea: 'aside' }}
        >
          <Card variant="outlined" sx={cardSx}>
            <CardContent sx={{ '&:last-child': { pb: 2 } }}>
              <Typography variant="h6" component="h2" sx={{ ...sectionTitleSx, mb: 1 }}>
                Contact and next step
              </Typography>
              <Stack spacing={1}>
                {resource.phone && (
                  <Button
                    component="a"
                    href={`tel:${resource.phone}`}
                    variant="contained"
                    size="large"
                    fullWidth
                    startIcon={<PhoneIcon />}
                    title={`Call ${resource.phone}`}
                    onClick={handleCallClick}
                    aria-label={`Call ${resource.name} at ${resource.phone}`}
                    sx={{ minHeight: 48, fontSize: '1rem', textTransform: 'none' }}
                  >
                    Call&nbsp;<span>{resource.phone}</span>
                  </Button>
                )}
                {hasSecondaryActions && (
                  <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                    {showDirections && (
                      <Button
                        component="a"
                        href={getDirectionsUrl()}
                        target="_blank"
                        rel="noopener noreferrer"
                        variant={resource.phone ? 'outlined' : 'contained'}
                        startIcon={<DirectionsIcon />}
                        onClick={handleDirectionsClick}
                        sx={{ flex: '1 1 0', minWidth: 120, minHeight: 44 }}
                      >
                        Directions
                      </Button>
                    )}
                    {website && (
                      <Button
                        component="a"
                        href={website}
                        target="_blank"
                        rel="noopener noreferrer"
                        variant={resource.phone || showDirections ? 'outlined' : 'contained'}
                        startIcon={<WebsiteIcon />}
                        title={`Visit ${website}`}
                        onClick={handleWebsiteClick}
                        sx={{ flex: '1 1 0', minWidth: 120, minHeight: 44 }}
                      >
                        Website
                      </Button>
                    )}
                    {resource.email && (
                      <Button
                        component="a"
                        href={`mailto:${resource.email}`}
                        variant="outlined"
                        startIcon={<EmailIcon />}
                        title={`Email ${resource.email}`}
                        sx={{ flex: '1 1 0', minWidth: 120, minHeight: 44 }}
                      >
                        Email
                      </Button>
                    )}
                  </Box>
                )}
                <Typography variant="body2" color="text.secondary" sx={{ pt: 0.5 }}>
                  {resource.appointment_required === true
                    ? 'Appointment required. Contact this organization to arrange a visit.'
                    : 'Ask about appointments, eligibility, and availability before visiting.'}
                </Typography>
                {(website || resource.email) && (
                  <Stack spacing={0.5}>
                    {website && (
                      <Typography variant="body2" color="text.secondary" sx={{ minWidth: 0 }}>
                        <MuiLink
                          href={website}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={handleWebsiteClick}
                          color="inherit"
                          underline="hover"
                          sx={{ overflowWrap: 'anywhere' }}
                        >
                          {getWebsiteLabel(website)}
                        </MuiLink>
                      </Typography>
                    )}
                    {resource.email && (
                      <Typography variant="body2" color="text.secondary" sx={{ minWidth: 0 }}>
                        <MuiLink
                          href={`mailto:${resource.email}`}
                          color="inherit"
                          underline="hover"
                          sx={{ overflowWrap: 'anywhere' }}
                        >
                          {resource.email}
                        </MuiLink>
                      </Typography>
                    )}
                  </Stack>
                )}
              </Stack>
            </CardContent>
          </Card>

          <Card variant="outlined" sx={cardSx} component="section" aria-label="Location map">
            <CardContent sx={{ '&:last-child': { pb: 2 } }}>
              <Typography variant="h6" component="h2" sx={{ ...sectionTitleSx, mb: 1 }}>
                {showDirections ? 'Location' : serviceAreaHeading || 'Service area'}
              </Typography>
              <Box component="address" sx={{ fontStyle: 'normal', mb: canShowMap ? 1.5 : 0 }}>
                {showDirections ? (
                  <MuiLink
                    onClick={handleDirectionsClick}
                    href={getDirectionsUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    underline="hover"
                    color="text.primary"
                    title="Open directions in Google Maps"
                  >
                    <Typography variant="body1" component="span" sx={{ display: 'block' }}>
                      {resource.address}
                    </Typography>
                    <Typography variant="body1" component="span" sx={{ display: 'block' }}>
                      {cityLine}
                    </Typography>
                  </MuiLink>
                ) : (
                  <>
                    {serviceAreaSummary ? (
                      <Typography variant="body1" component="div">
                        {serviceAreaSummary}
                      </Typography>
                    ) : (
                      <Typography variant="body1" component="div">
                        {[resource.city, resource.state].filter(Boolean).join(', ')}
                      </Typography>
                    )}
                    {!isNationwide && resource.address_type !== 'confidential' && (
                      <Typography variant="body2" color="text.secondary" component="div">
                        No walk-in address listed. Contact them to get started.
                      </Typography>
                    )}
                  </>
                )}
              </Box>
              {canShowMap && <ListingMap resource={resource} physical={showDirections} />}
              {canShowMap && !showDirections && serviceAreaMap?.label && (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                  Shaded area: {serviceAreaMap.label}
                  {serviceAreaMap.unresolved.length > 0 &&
                    `. Also serves ${serviceAreaMap.unresolved.join(', ')} (not drawn)`}
                </Typography>
              )}
            </CardContent>
          </Card>
        </Stack>

        {/* 3. What to know before going */}
        <Card
          variant="outlined"
          sx={{ ...cardSx, gridArea: 'details' }}
          component="section"
          aria-labelledby="resource-before-you-go"
        >
          <CardContent sx={{ '&:last-child': { pb: 2 } }}>
            <Typography id="resource-before-you-go" variant="h6" component="h2" sx={sectionTitleSx}>
              Before you go
            </Typography>
            <Box
              sx={{
                display: 'grid',
                gap: 2,
                gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
              }}
            >
              <Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
                  <ScheduleIcon color="action" fontSize="small" />
                  <Typography variant="subtitle2">Hours</Typography>
                </Box>
                {!resource.hours ? (
                  <Typography variant="body2" color="text.secondary">
                    Hours have not been confirmed. Contact before visiting.
                  </Typography>
                ) : typeof resource.hours === 'string' ? (
                  <Typography variant="body2" color="text.secondary">
                    {resource.hours}
                  </Typography>
                ) : (
                  <Box component="ul" sx={{ m: 0, pl: 2 }}>
                    {orderedHours.map(([day, hours]) => (
                      <Typography
                        key={day}
                        component="li"
                        variant="body2"
                        color="text.secondary"
                        sx={{ mb: 0.25 }}
                      >
                        <strong style={{ textTransform: 'capitalize' }}>{day}:</strong> {hours}
                      </Typography>
                    ))}
                  </Box>
                )}
              </Box>

              {/* Missing intake details are unknown, not permission to walk in. */}
              <Box>
                <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                  Who can use this service
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {resource.eligibility_requirements ||
                    'Eligibility details have not been provided. Contact the organization to check.'}
                </Typography>
              </Box>

              {languages.length > 0 && (
                <Box>
                  <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                    Languages
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {languages.join(', ')}
                  </Typography>
                </Box>
              )}

              {/* Only source-backed restrictions; silence is not a promise either way (B085). */}
              {recordRestrictions && (
                <Box>
                  <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                    Record-related restrictions
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {recordRestrictions}
                  </Typography>
                </Box>
              )}

              <Box>
                <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                  Cost and fees
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {fees || 'Call to ask about costs and fees.'}
                </Typography>
              </Box>

              <Box>
                <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                  Documents to bring
                </Typography>
                {requiredDocuments.length > 0 ? (
                  <Box component="ul" sx={{ m: 0, pl: 2 }}>
                    {requiredDocuments.map((document, index) => (
                      <Typography
                        key={`${document}-${index}`}
                        component="li"
                        variant="body2"
                        color="text.secondary"
                        sx={{ mb: 0.5 }}
                      >
                        {document}
                      </Typography>
                    ))}
                  </Box>
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    Call to ask which documents to bring.
                  </Typography>
                )}
              </Box>
            </Box>
          </CardContent>
        </Card>

        {/* 4. Services */}
        {hasServices ? (
          <Card
            variant="outlined"
            sx={{ ...cardSx, gridArea: 'services' }}
            component="section"
            aria-labelledby="resource-services"
          >
            <CardContent sx={{ '&:last-child': { pb: 1 } }}>
              <Typography id="resource-services" variant="h6" component="h2" sx={sectionTitleSx}>
                Services offered
              </Typography>
              <List dense disablePadding>
                {(resource.services_offered ?? []).map((service, index) => (
                  <ListItem key={index} disableGutters sx={{ alignItems: 'flex-start' }}>
                    <CheckCircleIcon color="success" sx={{ mr: 1, mt: '6px', fontSize: 18 }} />
                    <ListItemText primary={service} />
                  </ListItem>
                ))}
              </List>
            </CardContent>
          </Card>
        ) : null}

        {/* 5. Listing information */}
        <Box component="section" aria-label="Listing information" sx={{ gridArea: 'meta' }}>
          <Typography variant="subtitle2">About this listing</Typography>
          <Typography variant="body2" color="text.secondary">
            {resource.ai_last_verified
              ? 'Public-information checks do not confirm current openings or eligibility for you.'
              : reviewedDate
                ? 'Listing reviewed ' +
                  reviewedDate +
                  '. Contact the organization to confirm current details.'
                : 'Check date unavailable. Contact the organization to confirm current details.'}
          </Typography>
          {website && (
            <MuiLink
              onClick={handleWebsiteClick}
              href={website}
              target="_blank"
              rel="noopener noreferrer"
              variant="body2"
            >
              Check the organization’s website
            </MuiLink>
          )}

          {listingCategories.length > 0 && (
            <Box component="nav" aria-label="Categories" sx={{ mt: 2 }}>
              <Typography variant="subtitle2" color="text.secondary" gutterBottom>
                {resource.city ? `More help in ${resource.city}` : 'Categories'}
              </Typography>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                {listingCategories.map((category, index) =>
                  categoryChip(category as ResourceCategory, index === 0)
                )}
              </Box>
            </Box>
          )}

          {resource.tags && resource.tags.length > 0 && (
            <Box sx={{ mt: 2 }}>
              <Typography variant="subtitle2" color="text.secondary" gutterBottom>
                Tags
              </Typography>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                {resource.tags.map((tag) => (
                  <Link
                    key={tag}
                    href={
                      resource.city && resource.state
                        ? generateTagInCityUrl(resource.city, resource.state, tag)
                        : generateNationalTagUrl(tag)
                    }
                    style={{ textDecoration: 'none' }}
                  >
                    <Chip label={tag} size="small" variant="outlined" clickable />
                  </Link>
                ))}
              </Box>
            </Box>
          )}

          <Box sx={{ mt: 2 }}>
            <Button
              variant="text"
              size="small"
              startIcon={<FlagIcon />}
              onClick={() => setShowReportModal(true)}
              sx={{ ml: -1, textTransform: 'none' }}
            >
              Report a problem with this listing
            </Button>
          </Box>
          <ReportProblemModal
            open={showReportModal}
            onClose={() => setShowReportModal(false)}
            resourceId={resource.id}
            resourceName={resource.name}
          />
        </Box>
      </Box>

      {/* Ratings and reviews */}
      <Box sx={{ mt: 4 }}>
        {(resource.rating_count ?? 0) > 0 && (resource.rating_average ?? 0) > 0 && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
            <Rating
              value={resource.rating_average}
              precision={0.5}
              readOnly
              aria-label={`Average rating: ${resource.rating_average!.toFixed(1)} out of 5`}
            />
            <Typography variant="body2" color="text.secondary">
              <span>{resource.rating_average!.toFixed(1)}</span> (
              <span>{resource.rating_count}</span> rating
              {resource.rating_count !== 1 ? 's' : ''})
            </Typography>
          </Box>
        )}
        <Box>
          <Typography variant="body2" gutterBottom sx={{ fontWeight: 500 }}>
            Rate this resource:
          </Typography>
          <RatingStars resourceId={resource.id} resourceName={resource.name} />
        </Box>
      </Box>

      <Box sx={{ mt: 4 }}>
        {showReviewForm && (
          <Box sx={{ mb: 4 }}>
            <ReviewForm
              resourceId={resource.id}
              resourceName={resource.name}
              onSuccess={handleReviewSuccess}
              onCancel={() => setShowReviewForm(false)}
            />
          </Box>
        )}
        <ReviewsList resourceId={resource.id} onWriteReviewClick={() => setShowReviewForm(true)} />
      </Box>

      {/* Admin-Only Metadata Section */}
      {isAdmin && <AdminResourceMetadata resource={resource} />}
    </Box>
  )
}

export default ResourceDetail
