import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { getDriveClient } from "@/lib/drive"

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const { auth, folderId } = await getDriveClient()
    const client = await auth.getClient()
    const token = await client.getAccessToken()

    return NextResponse.json({
      token: token.token,
      folderId
    })
  } catch (err: any) {
    return NextResponse.json({ error: "Lỗi lấy token: " + err.message }, { status: 500 })
  }
}
