import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { Readable } from "stream"
import { authOptions } from "@/lib/auth"
import { uploadFileStreamToDrive } from "@/lib/drive"

export const maxDuration = 60

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024 // 15MB per file to prevent VPS RAM exhaustion

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 })
    }

    let formData: FormData
    try {
      formData = await req.formData()
    } catch {
      return NextResponse.json(
        { error: "Không thể đọc dữ liệu tệp tin. File có thể quá lớn." },
        { status: 413 }
      )
    }

    const files = formData.getAll("file") as File[]
    if (!files || files.length === 0) {
      return NextResponse.json({ error: "Chưa cung cấp file" }, { status: 400 })
    }

    for (const file of files) {
      if (file.size > MAX_UPLOAD_BYTES) {
        return NextResponse.json(
          { error: `Tệp "${file.name}" vượt quá giới hạn 15MB qua máy chủ.` },
          { status: 413 }
        )
      }
    }

    const viewLinks: string[] = []

    for (const file of files) {
      const nodeStream = Readable.fromWeb(file.stream() as any)
      const viewLink = await uploadFileStreamToDrive(
        nodeStream,
        file.name,
        file.type || "application/octet-stream"
      )
      if (!viewLink) {
        throw new Error("Google Drive không trả về link xem cho tệp: " + file.name)
      }
      viewLinks.push(viewLink)
    }

    return NextResponse.json({ url: viewLinks.join(", ") })
  } catch (err: any) {
    console.error("Upload route error:", err?.message || err)
    const message = err?.message || "Lỗi không xác định khi tải tệp lên"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
