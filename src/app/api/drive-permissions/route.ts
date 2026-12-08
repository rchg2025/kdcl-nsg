import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { getDriveClient } from "@/lib/drive"

export async function POST(request: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const { fileId } = await request.json()
    const { drive } = await getDriveClient()

    // Make the file publicly accessible
    await drive.permissions.create({
      fileId,
      requestBody: {
        role: "reader",
        type: "anyone",
      },
      supportsAllDrives: true
    })

    // Get the webViewLink
    const res = await drive.files.get({
      fileId,
      fields: "webViewLink",
      supportsAllDrives: true
    })

    return NextResponse.json({ url: res.data.webViewLink })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
