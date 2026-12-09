'use client'

import { useState, useEffect } from 'react'
import { Box, Rating, Typography, CircularProgress, Tooltip } from '@mui/material'
import { Star as StarIcon } from '@mui/icons-material'
import { useAuth } from '@/lib/hooks/useAuth'
import { useRouter } from 'next/navigation'

interface RatingStarsProps {
  resourceId: string
  resourceName: string
  /**
   * If true, shows as display-only (no interaction)
   */
  readOnly?: boolean
  /**
   * Size of the stars
   */
  size?: 'small' | 'medium' | 'large'
  /**
   * Callback function when auth modal should be shown
   */
  showAuthModal?: () => void
  /**
   * Callback when rating is successfully submitted
   */
  onRatingChange?: (rating: number) => void
}

/**
 * RatingStars component
 *
 * Interactive star rating component
 * - Requires authentication to rate
 * - Shows auth modal if not logged in
 * - Displays user's existing rating
 * - Updates rating on change
 * - Accessible with ARIA labels
 */
export function RatingStars({
  resourceId,
  resourceName,
  readOnly = false,
  size = 'medium',
  showAuthModal,
  onRatingChange,
}: RatingStarsProps) {
  const { user, isAuthenticated } = useAuth()
  const router = useRouter()
  const [rating, setRating] = useState<number | null>(null)
  const [hoverRating, setHoverRating] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [checking, setChecking] = useState(true)

  // Load user's existing rating
  useEffect(() => {
    async function loadRating() {
      if (user && resourceId && !readOnly) {
        setChecking(true)
        try {
          const response = await fetch(`/api/ratings?resourceId=${resourceId}`)
          const data = (await response.json()) as { rating?: number | null }
          setRating(data.rating ?? null)
        } catch (error) {
          console.error('Error loading rating:', error)
          setRating(null)
        }
        setChecking(false)
      } else {
        setChecking(false)
      }
    }
    loadRating()
  }, [user, resourceId, readOnly])

  const handleRatingChange = async (_event: React.SyntheticEvent, newValue: number | null) => {
    // If not authenticated, show auth modal or redirect
    if (!isAuthenticated) {
      if (showAuthModal) {
        showAuthModal()
      } else {
        sessionStorage.setItem('redirectAfterLogin', window.location.pathname)
        router.push('/auth/login')
      }
      return
    }

    if (!user || newValue === null || readOnly) return

    // The stars are disabled while saving, so they miss the pointer leaving; clear the hover
    // here or the caption stays on "Click to rate" (found by journey J9).
    setHoverRating(null)
    setLoading(true)

    try {
      const response = await fetch('/api/ratings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resourceId, rating: newValue }),
      })

      if (!response.ok) {
        const data = (await response.json()) as { error?: string }
        console.error('Failed to submit rating:', data.error)
        // Keep the old rating on error
      } else {
        setRating(newValue)
        onRatingChange?.(newValue)
      }
    } catch (error) {
      console.error('Failed to submit rating:', error)
    } finally {
      setLoading(false)
    }
  }

  const displayRating = hoverRating ?? rating

  // Show loading spinner while checking initial state
  if (checking && !readOnly) {
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <CircularProgress size={size === 'small' ? 16 : size === 'large' ? 28 : 20} />
        <Typography variant="caption" color="text.secondary">
          Loading...
        </Typography>
      </Box>
    )
  }

  const tooltipTitle = !isAuthenticated
    ? `Sign in to rate ${resourceName}`
    : rating
      ? `You rated this ${rating} star${rating !== 1 ? 's' : ''}`
      : `Rate ${resourceName}`

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Tooltip title={readOnly ? '' : tooltipTitle}>
          <Box>
            <Rating
              // Bind the saved rating, not the hovered one: with the hover as the value, clicking
              // the hovered star counted as clicking the current rating, which MUI treats as
              // "clear", so nothing was saved (found by visitor journey J9). Rating shows the
              // hover highlight itself.
              value={rating}
              onChange={handleRatingChange}
              onChangeActive={(_event, newHover) => {
                if (!readOnly) {
                  // MUI reports -1 when the pointer leaves; that means "no hover".
                  setHoverRating(newHover > 0 ? newHover : null)
                }
              }}
              disabled={loading || readOnly}
              size={size}
              emptyIcon={<StarIcon style={{ opacity: 0.3 }} fontSize="inherit" />}
              aria-label={`Rate ${resourceName}`}
              sx={{
                '& .MuiRating-iconFilled': {
                  color: 'warning.main',
                },
                '& .MuiRating-iconHover': {
                  color: 'warning.dark',
                },
                ...(readOnly
                  ? {}
                  : {
                      cursor: 'pointer',
                      '&:hover': {
                        opacity: 0.8,
                      },
                    }),
              }}
            />
          </Box>
        </Tooltip>
        {loading && <CircularProgress size={size === 'small' ? 12 : size === 'large' ? 20 : 16} />}
      </Box>
      {!readOnly && displayRating !== null && (
        <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: 'block' }}>
          {hoverRating
            ? `Click to rate ${hoverRating} star${hoverRating !== 1 ? 's' : ''}`
            : `Your rating: ${rating} star${rating !== 1 ? 's' : ''}`}
        </Typography>
      )}
    </Box>
  )
}
