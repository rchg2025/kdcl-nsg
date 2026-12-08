import NextAuth from "next-auth"
import { authOptions } from "@/lib/auth"
import GoogleProvider from "next-auth/providers/google"
import { prisma } from "@/lib/prisma"

const GOOGLE_OAUTH_CACHE_TTL_MS = 60_000
let cachedGoogleCreds: { clientId?: string; clientSecret?: string; expiresAt: number } | null = null

async function getGoogleOAuthCreds() {
  if (cachedGoogleCreds && cachedGoogleCreds.expiresAt > Date.now()) {
    return cachedGoogleCreds
  }
  const rows = await prisma.systemSetting.findMany({
    where: { key: { in: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] } }
  })
  const map = new Map(rows.map(r => [r.key, r.value]))
  cachedGoogleCreds = {
    clientId: map.get("GOOGLE_CLIENT_ID")?.trim(),
    clientSecret: map.get("GOOGLE_CLIENT_SECRET")?.trim(),
    expiresAt: Date.now() + GOOGLE_OAUTH_CACHE_TTL_MS,
  }
  return cachedGoogleCreds
}

const handler = async (req: any, res: any) => {
  const { clientId, clientSecret } = await getGoogleOAuthCreds()

  const providers = [...authOptions.providers]

  if (clientId && clientSecret) {
    providers.push(
      GoogleProvider({
        clientId,
        clientSecret
      })
    )
  }

  return NextAuth(req, res, {
    ...authOptions,
    providers
  })
}

export { handler as GET, handler as POST }
