import { NextRequest, NextResponse } from 'next/server'
import { checkAdminAuth } from '@/lib/utils/admin-auth'
import { db } from '@/lib/db/client'
import { users } from '@/lib/db/schema'
import { eq, desc, count } from 'drizzle-orm'
import { z } from 'zod'

// Account credentials never belong in management API responses.
const safeUserProjection = {
  id: users.id,
  email: users.email,
  phone: users.phone,
  name: users.name,
  avatarUrl: users.avatarUrl,
  isAdmin: users.isAdmin,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
}

export async function GET(request: NextRequest) {
  try {
    const auth = await checkAdminAuth(request)

    if (!auth.isAuthorized) {
      return NextResponse.json(
        { error: auth.error || 'Unauthorized' },
        { status: auth.error === 'Not authenticated' ? 401 : 403 }
      )
    }

    // Fetch all users
    const allUsers = await db.select(safeUserProjection).from(users).orderBy(desc(users.createdAt))

    // Note: Email addresses are stored in the users table now (after NextAuth migration)
    return NextResponse.json(allUsers)
  } catch (error) {
    console.error('Error fetching users:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

const userIdSchema = z.string().uuid()

// Only the fields the admin users page sends. Credentials, email and id are never accepted.
const userUpdatesSchema = z
  .object({
    name: z.string().trim().max(200).optional(),
    // Older clients sent split names; they are joined into the single name column.
    first_name: z.string().trim().max(100).optional(),
    last_name: z.string().trim().max(100).optional(),
    phone: z.string().trim().max(30).nullable().optional(),
    is_admin: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: 'No updates provided' })

const patchBodySchema = z.object({ userId: userIdSchema, updates: userUpdatesSchema })
const deleteBodySchema = z.object({ userId: userIdSchema })

function conflict(message: string) {
  return NextResponse.json({ error: message }, { status: 409 })
}

function auditLog(event: Record<string, unknown>) {
  // No audit table exists; emit a structured line for server logs.
  console.info(
    JSON.stringify({ event: 'admin_user_update', at: new Date().toISOString(), ...event })
  )
}

async function isLastAdmin(userId: string): Promise<boolean> {
  const [target] = await db
    .select({ id: users.id, isAdmin: users.isAdmin })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
  if (!target?.isAdmin) return false
  const [row] = await db.select({ n: count() }).from(users).where(eq(users.isAdmin, true))
  return Number(row?.n ?? 0) <= 1
}

function unauthorized(auth: { error?: string }) {
  return NextResponse.json(
    { error: auth.error || 'Unauthorized' },
    { status: auth.error === 'Not authenticated' ? 401 : 403 }
  )
}

async function readJson(request: NextRequest): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    return undefined
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await checkAdminAuth(request)
    if (!auth.isAuthorized) return unauthorized(auth)

    const parsed = deleteBodySchema.safeParse(await readJson(request))
    if (!parsed.success) {
      return NextResponse.json({ error: 'Missing or invalid userId' }, { status: 400 })
    }
    const { userId } = parsed.data

    if (auth.userId && auth.userId === userId) {
      return conflict('You cannot delete your own account')
    }
    if (await isLastAdmin(userId)) {
      return conflict('Cannot delete the last admin')
    }

    await db.delete(users).where(eq(users.id, userId))
    auditLog({ action: 'delete', targetUserId: userId, actor: auth.userId ?? auth.authMethod })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error deleting user:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await checkAdminAuth(request)
    if (!auth.isAuthorized) return unauthorized(auth)

    const parsed = patchBodySchema.safeParse(await readJson(request))
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid userId or updates' }, { status: 400 })
    }
    const { userId, updates } = parsed.data

    if (updates.is_admin === false) {
      if (auth.userId && auth.userId === userId) {
        return conflict('You cannot remove your own admin access')
      }
      if (await isLastAdmin(userId)) {
        return conflict('Cannot remove admin access from the last admin')
      }
    }

    const values: Partial<typeof users.$inferInsert> = { updatedAt: new Date() }
    if (updates.name !== undefined) {
      values.name = updates.name || null
    } else if (updates.first_name !== undefined || updates.last_name !== undefined) {
      values.name = [updates.first_name, updates.last_name].filter(Boolean).join(' ').trim() || null
    }
    if (updates.phone !== undefined) values.phone = updates.phone || null
    if (updates.is_admin !== undefined) values.isAdmin = updates.is_admin

    const [data] = await db
      .update(users)
      .set(values)
      .where(eq(users.id, userId))
      .returning(safeUserProjection)

    if (!data) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    auditLog({
      action: 'update',
      targetUserId: userId,
      actor: auth.userId ?? auth.authMethod,
      fields: Object.keys(updates),
    })

    return NextResponse.json(data)
  } catch (error) {
    console.error('Error updating user:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
