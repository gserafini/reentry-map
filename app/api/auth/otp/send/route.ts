import { randomInt } from 'node:crypto'
/**
 * POST /api/auth/otp/send
 *
 * Sends a phone OTP via Twilio
 * Stores a keyed hash of a 10-minute code in phone_otps; earlier codes for the phone expire.
 */

import { NextRequest, NextResponse } from 'next/server'
import { isSMSAuthEnabled } from '@/lib/api/settings'
import { hashOtp, OTP_DAILY_SENDS_GLOBAL, OTP_DAILY_SENDS_PER_PHONE } from '@/lib/auth/otp'
import { Pool } from 'pg'

// Database connection (lazy initialization)
let pool: Pool | null = null
function getPool(): Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is required')
    }
    const isLocalhost = ['localhost', '127.0.0.1', '[::1]'].includes(
      new URL(connectionString).hostname
    )
    pool = new Pool({
      connectionString,
      ssl: isLocalhost ? false : { rejectUnauthorized: true },
    })
  }
  return pool
}

// Twilio client (lazy initialization to avoid build errors with missing credentials)
function getTwilioClient() {
  // Dynamic import to avoid issues during build
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const twilio = require('twilio')
  return twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN)
}

/**
 * Normalize phone to E.164 format (+1XXXXXXXXXX)
 */
function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')

  if (digits.length === 11 && digits.startsWith('1')) {
    return `+${digits}`
  }

  if (digits.length === 10) {
    return `+1${digits}`
  }

  if (phone.startsWith('+')) {
    return phone
  }

  return `+${digits}`
}

/**
 * Generate a 6-digit OTP code
 */
function generateOtp(): string {
  return randomInt(100000, 1000000).toString()
}

interface OtpSendRequest {
  phone: string
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as OtpSendRequest
    const { phone } = body

    if (!phone) {
      return NextResponse.json({ error: 'Phone number is required' }, { status: 400 })
    }

    // Validate US phone number
    const normalizedPhone = normalizePhone(phone)
    if (!normalizedPhone.match(/^\+1\d{10}$/)) {
      return NextResponse.json({ error: 'Invalid US phone number format' }, { status: 400 })
    }

    // The admin SMS switch is enforced on the server, not only in the UI (B102).
    if (!(await isSMSAuthEnabled())) {
      return NextResponse.json({ error: 'Phone sign-in is not available' }, { status: 503 })
    }

    const twilioConfigured = Boolean(
      process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      process.env.TWILIO_PHONE_NUMBER
    )
    if (!twilioConfigured && process.env.NODE_ENV !== 'development') {
      return NextResponse.json({ error: 'SMS service not configured' }, { status: 503 })
    }

    // Durable limits in Postgres: one code a minute and OTP_DAILY_SENDS_PER_PHONE a day per
    // phone (B097), and a site-wide daily SMS ceiling (B102).
    const { rows: countRows } = await getPool().query<{
      recent: number
      phone_day: number
      global_day: number
    }>(
      `SELECT
         count(*) FILTER (WHERE phone = $1 AND created_at > NOW() - INTERVAL '60 seconds')::int AS recent,
         count(*) FILTER (WHERE phone = $1)::int AS phone_day,
         count(*)::int AS global_day
       FROM phone_otps
       WHERE created_at > NOW() - INTERVAL '24 hours'`,
      [normalizedPhone]
    )
    const counts = countRows[0] ?? { recent: 0, phone_day: 0, global_day: 0 }
    if (counts.recent > 0) {
      return NextResponse.json(
        { error: 'Please wait 60 seconds before requesting another code' },
        { status: 429 }
      )
    }
    if (counts.phone_day >= OTP_DAILY_SENDS_PER_PHONE) {
      return NextResponse.json(
        { error: 'Too many codes for this number today. Please try again tomorrow.' },
        { status: 429 }
      )
    }
    if (counts.global_day >= OTP_DAILY_SENDS_GLOBAL) {
      return NextResponse.json(
        { error: 'Phone sign-in is not available right now. Please try again later.' },
        { status: 429 }
      )
    }

    const code = generateOtp()

    // Only the newest code can be used: expire earlier unused codes (B097), and keep
    // just a keyed hash of the new one (B103). Old rows are purged after the cap window.
    await getPool().query(
      `UPDATE phone_otps SET expires_at = NOW()
       WHERE phone = $1 AND verified = false AND expires_at > NOW()`,
      [normalizedPhone]
    )
    await getPool().query(
      `INSERT INTO phone_otps (phone, code_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
      [normalizedPhone, hashOtp(normalizedPhone, code)]
    )
    await getPool().query(`DELETE FROM phone_otps WHERE created_at < NOW() - INTERVAL '2 days'`)

    if (!twilioConfigured) {
      // Development only (checked above): return the code instead of texting it.
      return NextResponse.json({
        success: true,
        message: 'Verification code sent (dev mode)',
        devCode: code,
      })
    }

    // Send SMS via Twilio
    await getTwilioClient().messages.create({
      body: `Your Reentry Map verification code is: ${code}. It expires in 10 minutes.`,
      from: process.env.TWILIO_PHONE_NUMBER,
      to: normalizedPhone,
    })

    return NextResponse.json({
      success: true,
      message: 'Verification code sent',
    })
  } catch (error) {
    console.error('Error sending OTP:', error)
    return NextResponse.json({ error: 'Failed to send verification code' }, { status: 500 })
  }
}
