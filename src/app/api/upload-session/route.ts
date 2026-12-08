import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { getDriveClient } from "@/lib/drive"

export async function POST(request: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const { name, mimeType } = await request.json()
    const { auth, monthFolderId } = await getDriveClient()

    const requestBody = {
      name,
      parents: [monthFolderId]
    }

    const client = await auth.getClient()
    const token = await client.getAccessToken()

    const fetchUrl = new URL("https://www.googleapis.com/upload/drive/v3/files")
    fetchUrl.searchParams.set("uploadType", "resumable")
    fetchUrl.searchParams.set("supportsAllDrives", "true")

    const startRes = await fetch(fetchUrl.toString(), {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token.token}`,
        "Content-Type": "application/json",
        "X-Upload-Content-Type": mimeType,
        "Origin": new URL(request.url).origin || "http://localhost:3000"
      },
      body: JSON.stringify(requestBody)
    })

    if (!startRes.ok) {
      const err = await startRes.text()
      return NextResponse.json({ error: "Lỗi máy chủ không thể khởi tạo luồng tải lên: " + err }, { status: 500 })
    }

    const uploadUrl = startRes.headers.get("Location")
    if (!uploadUrl) {
      return NextResponse.json({ error: "Không lấy được Location session từ Google" }, { status: 500 })
    }

    return NextResponse.json({ uploadUrl })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
