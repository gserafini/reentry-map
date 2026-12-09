'use client'

import { SignUpForm } from '@/components/sign-up-form'
import { PhoneAuth } from '@/components/auth/PhoneAuth'
import { getFeatureFlags } from '@/lib/api/settings-client'
import { Box, Tab, Tabs } from '@mui/material'
import { useEffect, useState } from 'react'

export default function Page() {
  const [authMethod, setAuthMethod] = useState<'email' | 'phone'>('email')
  // Phone sign-up only when SMS sign-in is on and a provider is set up (as in the
  // sign-in dialog); otherwise the Phone tab could only fail.
  const [phoneAvailable, setPhoneAvailable] = useState(false)

  useEffect(() => {
    let active = true
    getFeatureFlags().then((flags) => {
      if (active) setPhoneAvailable(Boolean(flags.smsAuth && flags.smsProviderConfigured))
    })
    return () => {
      active = false
    }
  }, [])

  return (
    <div className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-sm">
        {phoneAvailable && (
          <Box sx={{ mb: 2 }}>
            <Tabs
              value={authMethod}
              onChange={(_, value) => setAuthMethod(value)}
              variant="fullWidth"
              aria-label="authentication method tabs"
            >
              <Tab label="Email" value="email" />
              <Tab label="Phone" value="phone" />
            </Tabs>
          </Box>
        )}
        {phoneAvailable && authMethod === 'phone' ? <PhoneAuth /> : <SignUpForm />}
      </div>
    </div>
  )
}
