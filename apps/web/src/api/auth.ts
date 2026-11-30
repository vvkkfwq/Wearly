import { jsonBody, readJson, requireOk } from './http'

export interface AuthSession {
  required: boolean
  authenticated: boolean
}

export async function getSession(): Promise<AuthSession> {
  return readJson<AuthSession>(await fetch('/api/auth/session'))
}

export async function login(passcode: string): Promise<AuthSession> {
  return readJson<AuthSession>(await fetch('/api/auth/login', jsonBody('POST', { passcode })))
}

export async function logout(): Promise<void> {
  requireOk(await fetch('/api/auth/logout', { method: 'POST' }))
}
