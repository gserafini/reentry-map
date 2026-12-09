import { z } from 'zod'

// The boolean toggles the admin UI can change. Everything else in app_settings
// (id, timestamps, sms_provider_configured, contact info) is not writable here.
export const appSettingsUpdateSchema = z
  .object({
    sms_auth_enabled: z.boolean(),
    ai_master_enabled: z.boolean(),
    ai_verification_enabled: z.boolean(),
    ai_discovery_enabled: z.boolean(),
    ai_enrichment_enabled: z.boolean(),
    ai_realtime_monitoring_enabled: z.boolean(),
  })
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: 'No settings provided' })

export type AppSettingsUpdate = z.infer<typeof appSettingsUpdateSchema>
