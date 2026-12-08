import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { processChatbotRequest } from "@/services/chatbot.service"

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session || !session.user) {
      return NextResponse.json({ error: "Unauthorized. Vui lòng đăng nhập để sử dụng Chatbot." }, { status: 401 })
    }

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: {
        id: true,
        name: true,
        role: true,
        departmentId: true
      }
    })
    
    if (!user) {
      return NextResponse.json({ error: "Không tìm thấy người dùng." }, { status: 403 })
    }

    const { messages } = await req.json()
    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json({ error: "Missing messages" }, { status: 400 })
    }

    const responseText = await processChatbotRequest(messages, user)

    return NextResponse.json({
      role: "model",
      content: responseText
    })
  } catch (error: any) {
    console.error("Chatbot Error:", error)
    let errorMessage = "Đã xảy ra lỗi hệ thống khi gọi AI."
    if (typeof error?.message === 'string') {
      if (error.message.includes('503') || error.message.includes('high demand') || error.message.includes('UNAVAILABLE')) {
        errorMessage = "Hệ thống AI hiện đang quá tải do lượng truy cập cao. Vui lòng thử lại sau vài phút."
      } else {
        try {
          const parsed = JSON.parse(error.message)
          if (parsed.error?.message) {
            errorMessage = parsed.error.message
          }
        } catch (e) {
          errorMessage = error.message
        }
      }
    }
    return NextResponse.json({ error: errorMessage }, { status: 500 })
  }
}
