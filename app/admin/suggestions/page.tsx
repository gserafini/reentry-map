'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Container,
  Typography,
  Box,
  Card,
  CardContent,
  CardActions,
  Button,
  Chip,
  CircularProgress,
  Alert,
  Stack,
  TextField,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
} from '@mui/material'
import { Lightbulb as LightbulbIcon } from '@mui/icons-material'
import { useAuth } from '@/lib/hooks/useAuth'
import { checkCurrentUserIsAdmin } from '@/lib/utils/admin'
import { getPendingSuggestions, updateSuggestionStatus } from '@/lib/api/suggestions-client'
import type { Database } from '@/lib/types/database'
import { safeHttpUrl } from '@/lib/utils/safe-url'

type ResourceSuggestion = Database['public']['Tables']['resource_suggestions']['Row']

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']

/** Submitted hours are free text from the form, or a weekly schedule; show either in plain words. */
function hoursLines(hours: ResourceSuggestion['hours']): string[] {
  if (!hours) return []
  if (typeof hours === 'string') return hours.trim() ? [hours.trim()] : []
  const entries = Object.entries(hours).filter(([, value]) => value != null && String(value).trim())
  entries.sort(([a], [b]) => {
    const ia = DAYS.indexOf(a.toLowerCase())
    const ib = DAYS.indexOf(b.toLowerCase())
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
  })
  return entries.map(
    ([day, value]) => `${day.charAt(0).toUpperCase()}${day.slice(1)}: ${String(value)}`
  )
}

export default function AdminSuggestionsPage() {
  const { user, isLoading: authLoading, isAuthenticated } = useAuth()
  const router = useRouter()
  const [isAdmin, setIsAdmin] = useState(false)
  const [checkingAdmin, setCheckingAdmin] = useState(true)
  const [suggestions, setSuggestions] = useState<ResourceSuggestion[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionInProgress, setActionInProgress] = useState(false)
  const [selectedSuggestion, setSelectedSuggestion] = useState<ResourceSuggestion | null>(null)
  const [showRejectDialog, setShowRejectDialog] = useState(false)
  const [adminNotes, setAdminNotes] = useState('')

  // Check admin status
  useEffect(() => {
    async function checkAdmin() {
      if (!authLoading && !isAuthenticated) {
        router.push('/auth/login?redirect=/admin/suggestions')
        return
      }

      if (user) {
        const adminStatus = await checkCurrentUserIsAdmin()
        setIsAdmin(adminStatus)

        if (!adminStatus) {
          router.push('/')
        }

        setCheckingAdmin(false)
      }
    }

    checkAdmin()
  }, [user, authLoading, isAuthenticated, router])

  // Fetch pending suggestions
  useEffect(() => {
    async function fetchSuggestions() {
      if (!isAdmin) return

      setLoading(true)
      setError(null)

      const { data, error: fetchError } = await getPendingSuggestions()

      if (fetchError) {
        setError('Failed to load suggestions. Please try again.')
      } else {
        setSuggestions(data || [])
      }

      setLoading(false)
    }

    if (isAdmin && !checkingAdmin) {
      fetchSuggestions()
    }
  }, [isAdmin, checkingAdmin])

  const handleApprove = async (suggestion: ResourceSuggestion) => {
    setActionInProgress(true)

    const { error } = await updateSuggestionStatus(
      suggestion.id,
      'approved',
      'Approved and added to resources'
    )

    if (error) {
      alert('Failed to approve suggestion')
    } else {
      setSuggestions((prev) => prev.filter((s) => s.id !== suggestion.id))
    }

    setActionInProgress(false)
  }

  const handleReject = (suggestion: ResourceSuggestion) => {
    setSelectedSuggestion(suggestion)
    setShowRejectDialog(true)
  }

  const confirmReject = async () => {
    if (!selectedSuggestion) return

    setActionInProgress(true)

    const { error } = await updateSuggestionStatus(
      selectedSuggestion.id,
      'rejected',
      adminNotes || 'Rejected'
    )

    if (error) {
      alert('Failed to reject suggestion')
    } else {
      setSuggestions((prev) => prev.filter((s) => s.id !== selectedSuggestion.id))
      setShowRejectDialog(false)
      setAdminNotes('')
      setSelectedSuggestion(null)
    }

    setActionInProgress(false)
  }

  const handleMarkDuplicate = async (suggestion: ResourceSuggestion) => {
    setActionInProgress(true)

    const { error } = await updateSuggestionStatus(
      suggestion.id,
      'duplicate',
      'Marked as duplicate'
    )

    if (error) {
      alert('Failed to mark as duplicate')
    } else {
      setSuggestions((prev) => prev.filter((s) => s.id !== suggestion.id))
    }

    setActionInProgress(false)
  }

  if (authLoading || checkingAdmin) {
    return (
      <Container maxWidth="lg" sx={{ py: 4 }}>
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
          <CircularProgress />
        </Box>
      </Container>
    )
  }

  if (!isAdmin) {
    return null
  }

  return (
    <Container maxWidth="lg" sx={{ py: 4 }}>
      {/* Header */}
      <Box sx={{ mb: 4, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Box>
          <Typography variant="h4" component="h1" gutterBottom>
            Review Suggestions
          </Typography>
          <Typography variant="body1" color="text.secondary">
            Review and approve community-submitted resource suggestions
          </Typography>
        </Box>
        <Button variant="outlined" onClick={() => router.push('/admin')}>
          Back to Dashboard
        </Button>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 3 }}>
          {error}
        </Alert>
      )}

      {loading && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
          <CircularProgress />
        </Box>
      )}

      {!loading && suggestions.length === 0 && (
        <Box sx={{ textAlign: 'center', py: 8 }}>
          <LightbulbIcon sx={{ fontSize: 80, color: 'text.secondary', mb: 2 }} />
          <Typography variant="h6" gutterBottom>
            No pending suggestions
          </Typography>
          <Typography variant="body1" color="text.secondary">
            All suggestions have been reviewed!
          </Typography>
        </Box>
      )}

      {!loading && suggestions.length > 0 && (
        <Stack spacing={2}>
          {suggestions.map((suggestion) => (
            <Card key={suggestion.id} variant="outlined">
              <CardContent>
                <Box
                  sx={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                    mb: 2,
                  }}
                >
                  <Box>
                    <Typography variant="h6" gutterBottom>
                      {suggestion.name}
                    </Typography>
                    <Chip label={suggestion.category} size="small" sx={{ mb: 1 }} />
                    <Typography variant="caption" color="text.secondary" display="block">
                      Submitted:{' '}
                      {suggestion.created_at
                        ? new Date(suggestion.created_at).toLocaleDateString()
                        : 'Unknown'}
                    </Typography>
                  </Box>
                </Box>

                {suggestion.description && (
                  <Typography variant="body2" color="text.secondary" paragraph>
                    {suggestion.description}
                  </Typography>
                )}

                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
                    gap: 2,
                    mt: 2,
                  }}
                >
                  {suggestion.address && (
                    <Typography variant="body2">
                      <strong>Address:</strong> {suggestion.address}
                    </Typography>
                  )}
                  {suggestion.phone && (
                    <Typography variant="body2">
                      <strong>Phone:</strong> {suggestion.phone}
                    </Typography>
                  )}
                  {suggestion.website && (
                    <Typography variant="body2">
                      <strong>Website:</strong>{' '}
                      {safeHttpUrl(suggestion.website) ? (
                        <a
                          href={safeHttpUrl(suggestion.website) ?? undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {suggestion.website}
                        </a>
                      ) : (
                        suggestion.website
                      )}
                    </Typography>
                  )}
                  {suggestion.email && (
                    <Typography variant="body2">
                      <strong>Email:</strong>{' '}
                      <a href={`mailto:${suggestion.email}`}>{suggestion.email}</a>
                    </Typography>
                  )}
                  {hoursLines(suggestion.hours).length > 0 && (
                    <Typography variant="body2" component="div">
                      <strong>Hours:</strong>{' '}
                      {hoursLines(suggestion.hours).map((line) => (
                        <span key={line} style={{ display: 'block' }}>
                          {line}
                        </span>
                      ))}
                    </Typography>
                  )}
                  {suggestion.latitude != null && suggestion.longitude != null && (
                    <Typography variant="body2">
                      <strong>Location:</strong>{' '}
                      <a
                        href={`https://www.openstreetmap.org/?mlat=${suggestion.latitude}&mlon=${suggestion.longitude}#map=18/${suggestion.latitude}/${suggestion.longitude}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {Number(suggestion.latitude).toFixed(5)},{' '}
                        {Number(suggestion.longitude).toFixed(5)}
                      </a>
                    </Typography>
                  )}
                </Box>

                {suggestion.reason && (
                  <Alert severity="info" icon={false} sx={{ mt: 2 }}>
                    <Typography variant="body2">
                      <strong>Notes from the person who suggested it:</strong>{' '}
                      <span>{suggestion.reason}</span>
                    </Typography>
                  </Alert>
                )}

                {suggestion.review_notes && (
                  <Alert severity="info" sx={{ mt: 2 }}>
                    <Typography variant="body2">
                      <strong>Review Notes:</strong> {suggestion.review_notes}
                    </Typography>
                  </Alert>
                )}
              </CardContent>
              <CardActions sx={{ justifyContent: 'flex-end', gap: 1, px: 2, pb: 2 }}>
                <Button
                  size="small"
                  onClick={() => handleMarkDuplicate(suggestion)}
                  disabled={actionInProgress}
                >
                  Mark Duplicate
                </Button>
                <Button
                  size="small"
                  color="error"
                  onClick={() => handleReject(suggestion)}
                  disabled={actionInProgress}
                >
                  Reject
                </Button>
                <Button
                  size="small"
                  variant="contained"
                  color="success"
                  onClick={() => handleApprove(suggestion)}
                  disabled={actionInProgress}
                >
                  Approve
                </Button>
              </CardActions>
            </Card>
          ))}
        </Stack>
      )}

      {/* Reject Dialog */}
      <Dialog
        open={showRejectDialog}
        onClose={() => setShowRejectDialog(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>Reject Suggestion</DialogTitle>
        <DialogContent>
          <Typography variant="body2" paragraph>
            Please provide a reason for rejecting this suggestion:
          </Typography>
          <TextField
            multiline
            rows={3}
            value={adminNotes}
            onChange={(e) => setAdminNotes(e.target.value)}
            fullWidth
            placeholder="This will be visible to the user"
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setShowRejectDialog(false)} disabled={actionInProgress}>
            Cancel
          </Button>
          <Button
            onClick={confirmReject}
            color="error"
            variant="contained"
            disabled={actionInProgress}
          >
            {actionInProgress ? <CircularProgress size={24} /> : 'Reject'}
          </Button>
        </DialogActions>
      </Dialog>
    </Container>
  )
}
