import { Router } from 'express'
import { hashPassword, signToken, verifyPassword } from '../auth.js'
import { currentUserId, handle, requireAuth } from '../middleware.js'
import { rateLimit } from '../ratelimit.js'
import {
  createUser,
  deleteUser,
  findUserByEmail,
  findUserRaw,
  getUser,
  logActivity,
  updatePassword,
  updateUser,
} from '../repo.js'
import { isValidEmail } from '../util.js'
import { DOMAINS, type Domain, type Role } from '../types.js'

export const authRouter = Router()

const AVATARS = ['mint', 'amber', 'violet', 'sky', 'rose', 'lime']

authRouter.post(
  '/signup',
  rateLimit({ windowMs: 15 * 60_000, max: 10, message: 'Too many accounts from here. Try again later.' }),
  handle(async (req, res) => {
    const { name, email, password, role, domain, headline, company, years } = req.body ?? {}

    if (typeof name !== 'string' || name.trim().length < 2) {
      return res.status(400).json({ error: 'Please enter your full name.' })
    }
    if (typeof email !== 'string' || !isValidEmail(email.trim())) {
      return res.status(400).json({ error: 'That email address does not look right.' })
    }
    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ error: 'Password needs at least 8 characters.' })
    }

    const existing = await findUserByEmail(email.trim())
    if (existing) {
      return res
        .status(409)
        .json({ error: 'An account with this email already exists. Try signing in.' })
    }

    const safeRole: Role = role === 'senior' ? 'senior' : 'junior'
    const safeDomain: Domain = DOMAINS.includes(domain) ? (domain as Domain) : 'tech'

    const user = await createUser({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      passwordHash: hashPassword(password),
      role: safeRole,
      domain: safeDomain,
      headline:
        typeof headline === 'string' && headline.trim()
          ? headline.trim()
          : safeRole === 'senior'
            ? `Senior mentor in ${safeDomain}`
            : `Learning ${safeDomain}`,
      years: Number.isFinite(Number(years)) ? Math.max(0, Math.min(40, Number(years))) : 0,
      company: typeof company === 'string' ? company.trim() : '',
      avatar: AVATARS[Math.floor(Math.random() * AVATARS.length)],
    })

    await logActivity({
      type: 'signup',
      actorId: user.id,
      text: `joined Pocket Mentor as a ${safeRole}`,
    })

    res.status(201).json({ token: signToken(user.id), user })
  }),
)

authRouter.post(
  '/login',
  rateLimit({ windowMs: 15 * 60_000, max: 10, message: 'Too many sign-in attempts. Wait a few minutes.' }),
  handle(async (req, res) => {
    const { email, password } = req.body ?? {}
    if (typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password are required.' })
    }
    const record = await findUserByEmail(email.trim())
    if (!record || !verifyPassword(password, record.password_hash)) {
      return res.status(401).json({ error: 'Email or password is incorrect.' })
    }
    const user = await getUser(record.id, record.id)
    res.json({ token: signToken(record.id), user })
  }),
)

authRouter.get(
  '/me',
  requireAuth,
  handle(async (req, res) => {
    const id = currentUserId(req)!
    const user = await getUser(id, id)
    if (!user) return res.status(404).json({ error: 'Account not found.' })
    res.json({ user })
  }),
)

authRouter.patch(
  '/me',
  requireAuth,
  handle(async (req, res) => {
    const id = currentUserId(req)!
    const { name, headline, bio, domain, years, company, role } = req.body ?? {}
    const user = await updateUser(id, {
      name: typeof name === 'string' && name.trim().length >= 2 ? name.trim() : undefined,
      headline: typeof headline === 'string' ? headline.trim().slice(0, 160) : undefined,
      bio: typeof bio === 'string' ? bio.trim().slice(0, 1200) : undefined,
      company: typeof company === 'string' ? company.trim().slice(0, 80) : undefined,
      domain: DOMAINS.includes(domain) ? (domain as Domain) : undefined,
      role: role === 'junior' || role === 'senior' ? (role as Role) : undefined,
      years:
        years !== undefined && Number.isFinite(Number(years))
          ? Math.max(0, Math.min(40, Number(years)))
          : undefined,
    })
    if (!user) return res.status(404).json({ error: 'Account not found.' })
    res.json({ user })
  }),
)

/** DELETE /api/auth/me — the account and everything it wrote. */
authRouter.delete(
  '/me',
  requireAuth,
  handle(async (req, res) => {
    await deleteUser(currentUserId(req)!)
    res.json({ ok: true })
  }),
)

/** POST /api/auth/password — change it while signed in. */
authRouter.post(
  '/password',
  requireAuth,
  handle(async (req, res) => {
    const id = currentUserId(req)!
    const { currentPassword, newPassword } = req.body ?? {}
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({ error: 'The new password needs at least 8 characters.' })
    }
    const record = await findUserRaw(id)
    if (!record || typeof currentPassword !== 'string') {
      return res.status(400).json({ error: 'Enter your current password.' })
    }
    if (!verifyPassword(currentPassword, record.password_hash)) {
      return res.status(401).json({ error: 'That is not your current password.' })
    }
    await updatePassword(id, hashPassword(newPassword))
    res.json({ ok: true })
  }),
)
