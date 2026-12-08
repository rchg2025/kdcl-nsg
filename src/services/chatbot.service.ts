import { prisma } from "@/lib/prisma"
import { GoogleGenAI } from "@google/genai"

const MAX_CONTEXT_CHARS = 35000
const MAX_HISTORY_MESSAGES = 12

let cachedAiKey: string | null = null
let cachedAiClient: GoogleGenAI | null = null

function getAiClient(apiKey: string) {
  if (cachedAiClient && cachedAiKey === apiKey) {
    return cachedAiClient
  }
  cachedAiClient = new GoogleGenAI({ apiKey })
  cachedAiKey = apiKey
  return cachedAiClient
}

function extractFirstFileUrl(fileUrl: string | null): string {
  if (!fileUrl) return ""
  try {
    const arr = JSON.parse(fileUrl)
    if (Array.isArray(arr) && arr.length > 0 && arr[0]?.url) {
      return arr[0].url
    }
  } catch {
    // Fallback to raw URL check
  }
  return fileUrl.startsWith("http") ? fileUrl : ""
}

function formatEvidenceLines(ev: any, indent: string): string {
  const parsedFileUrl = extractFirstFileUrl(ev.fileUrl)
  let out = `${indent}- File/Nội dung: ${ev.content || "Tệp đính kèm"}${parsedFileUrl ? ` (Link tài liệu: ${parsedFileUrl})` : ""} | Trạng thái: ${ev.status} | Người nộp: ${ev.collaborator?.name || "Ẩn danh"}\n`
  if (ev.status === "REJECTED" && ev.rejectReason) {
    out += `${indent}  Lý do từ chối: ${ev.rejectReason} (Người duyệt: ${ev.reviewer?.name || "Ẩn danh"})\n`
  }
  if (ev.evaluations && ev.evaluations.length > 0) {
    for (const evalRecord of ev.evaluations) {
      out += `${indent}  Đánh giá: ${evalRecord.isApproved ? "Đạt" : "Không đạt"} - Nhận xét: ${evalRecord.comments || ""} (Người đánh giá: ${evalRecord.evaluator?.name || "Ẩn danh"})\n`
    }
  }
  return out
}

export async function processChatbotRequest(messages: any[], user: any) {
  // 1. Lấy cấu hình Chatbot
  const settingsRecords = await prisma.systemSetting.findMany({
    where: {
      key: {
        in: ["CHATBOT_ENABLED", "CHATBOT_API_KEY"]
      }
    }
  })

  const settings: Record<string, string> = {}
  settingsRecords.forEach(s => { settings[s.key] = s.value })

  if (settings["CHATBOT_ENABLED"] !== "true") {
    throw new Error("Chatbot AI hiện đang bị vô hiệu hoá.")
  }

  const apiKey = settings["CHATBOT_API_KEY"] || process.env.GEMINI_API_KEY
  if (!apiKey) {
    throw new Error("Chưa cấu hình Gemini API Key. Vui lòng liên hệ Admin.")
  }

  const isCollaborator = user.role === "COLLABORATOR"
  const evidenceWhere: any = isCollaborator
    ? (user.departmentId
        ? { OR: [{ collaboratorId: user.id }, { collaborator: { departmentId: user.departmentId } }] }
        : { collaboratorId: user.id })
    : {}

  // 2. Thống kê tổng quan bằng DB aggregation (không load toàn bộ bảng vào RAM)
  const [totalStandards, totalCriteria, totalItems, statusCounts] = await Promise.all([
    prisma.standard.count(),
    prisma.criterion.count(),
    prisma.evidenceItem.count(),
    prisma.evidence.groupBy({
      by: ["status"],
      where: evidenceWhere,
      _count: { _all: true }
    })
  ])

  let evPending = 0
  let evApproved = 0
  let evRejected = 0
  for (const row of statusCounts) {
    if (row.status === "PENDING") evPending = row._count._all
    else if (row.status === "APPROVED") evApproved = row._count._all
    else if (row.status === "REJECTED") evRejected = row._count._all
  }

  // 3. Truy xuất dữ liệu có chọn lọc (chỉ select trường cần thiết, lọc theo quyền ngay ở DB)
  const evidenceSelect = {
    content: true,
    fileUrl: true,
    status: true,
    rejectReason: true,
    collaborator: { select: { name: true } },
    reviewer: { select: { name: true } },
    evaluations: {
      orderBy: { createdAt: "desc" as const },
      take: 3,
      select: {
        isApproved: true,
        comments: true,
        evaluator: { select: { name: true } }
      }
    }
  }

  const standards = await prisma.standard.findMany({
    orderBy: [{ year: "desc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      description: true,
      criteria: {
        orderBy: { name: "asc" },
        select: {
          name: true,
          description: true,
          items: {
            orderBy: { createdAt: "asc" },
            select: {
              name: true,
              description: true,
              evidences: {
                where: evidenceWhere,
                orderBy: { createdAt: "desc" },
                take: 5,
                select: evidenceSelect
              }
            }
          },
          evidences: {
            where: { ...evidenceWhere, evidenceItemId: null },
            orderBy: { createdAt: "desc" },
            take: 5,
            select: evidenceSelect
          }
        }
      }
    }
  })

  // Sắp xếp ưu tiên các Tiêu chuẩn có chứa từ khóa trong câu hỏi mới nhất
  const lastUserMsg = [...messages].reverse().find(m => m.role === "user")?.content?.toLowerCase() || ""
  const keywords = lastUserMsg.split(/\s+/).filter((w: string) => w.length >= 2).slice(0, 8)

  const scoredStandards = standards.map(std => {
    let score = 0
    if (keywords.length > 0) {
      const stdText = `${std.name} ${std.description || ""}`.toLowerCase()
      for (const kw of keywords) {
        if (stdText.includes(kw)) score += 3
      }
      for (const cri of std.criteria) {
        const criText = `${cri.name} ${cri.description || ""}`.toLowerCase()
        for (const kw of keywords) {
          if (criText.includes(kw)) score += 1
        }
      }
    }
    return { std, score }
  }).sort((a, b) => b.score - a.score)

  // Xây dựng chuỗi Context có giới hạn kích thước an toàn
  let contextStr = "DỮ LIỆU HỆ THỐNG ĐẢM BẢO CHẤT LƯỢNG:\n\n"
  contextStr += `THỐNG KÊ TỔNG QUAN:\n- Tổng số Tiêu chuẩn: ${totalStandards}\n- Tổng số Tiêu chí: ${totalCriteria}\n- Tổng số Yêu cầu minh chứng: ${totalItems}\n- Minh chứng Đang chờ duyệt (PENDING): ${evPending}\n- Minh chứng Đã duyệt (APPROVED): ${evApproved}\n- Minh chứng Bị từ chối (REJECTED): ${evRejected}\n\n`

  let detailsStr = ""
  for (const { std } of scoredStandards) {
    let stdBlock = `Tiêu chuẩn: ${std.name} - ${std.description || ""} (Link: /admin/criteria/${std.id})\n`

    for (const cri of std.criteria) {
      stdBlock += `  + Tiêu chí: ${cri.name} - ${cri.description || ""}\n`

      if (cri.evidences && cri.evidences.length > 0) {
        stdBlock += `    Tài liệu minh chứng chung cho Tiêu chí này:\n`
        for (const ev of cri.evidences) {
          stdBlock += formatEvidenceLines(ev, "      ")
        }
      }

      if (cri.items.length > 0) {
        stdBlock += `    Danh sách các yêu cầu minh chứng:\n`
        for (const item of cri.items) {
          stdBlock += `      - ${item.name}: ${item.description || ""}\n`
          if (item.evidences && item.evidences.length > 0) {
            stdBlock += `        Tài liệu đã nộp cho yêu cầu này:\n`
            for (const ev of item.evidences) {
              stdBlock += formatEvidenceLines(ev, "          ")
            }
          }
        }
      }
    }
    stdBlock += "\n"

    if (detailsStr.length + stdBlock.length > MAX_CONTEXT_CHARS) {
      detailsStr += `Tiêu chuẩn: ${std.name} (Link: /admin/criteria/${std.id}) - [${std.criteria.length} tiêu chí, xem chi tiết tại trang Tiêu chí]\n`
    } else {
      detailsStr += stdBlock
    }
  }

  contextStr += detailsStr

  const systemInstruction = `Bạn là trợ lý AI chuyên môn về Đảm bảo chất lượng (QA) của trường học/tổ chức.
Người dùng hiện tại đang giao tiếp với bạn có vai trò là: ${user.role} (Tên: ${user.name || 'Ẩn danh'}).
Nhiệm vụ của bạn là trả lời các câu hỏi của người dùng một cách NGẮN GỌN, CHÍNH XÁC và DỄ HIỂU dựa trên DỮ LIỆU HỆ THỐNG được cung cấp bên dưới, và đưa ra câu trả lời phù hợp với nhóm quyền của họ.
Nếu người dùng hỏi thông tin không có trong DỮ LIỆU HỆ THỐNG, hãy lịch sự từ chối hoặc nói rằng bạn không có thông tin về vấn đề đó trong hệ thống tiêu chí hiện tại. Hãy dùng định dạng Markdown để câu trả lời được đẹp mắt.

QUAN TRỌNG: Khi bạn cung cấp thông tin về bất kỳ Tiêu chuẩn nào, hãy LUÔN LUÔN chèn link (dạng Markdown) dẫn đến Tiêu chuẩn đó dựa vào (Link: ...) được cung cấp trong dữ liệu. Ví dụ: [Tiêu chuẩn 1](/admin/criteria/clabc123). Nếu người dùng hỏi về Tiêu chí, bạn cũng nên đính kèm link của Tiêu chuẩn chứa Tiêu chí đó để họ bấm vào xem chi tiết.
ĐẶC BIỆT QUAN TRỌNG: Khi nhắc đến hoặc liệt kê bất kỳ tài liệu, minh chứng nào có chứa (Link tài liệu: ...), bạn BẮT BUỘC phải tạo liên kết dạng Markdown để người dùng bấm vào xem được tài liệu đó. Đảm bảo url trong ngoặc đơn () là một url hợp lệ. Ví dụ: [Kế hoạch khảo sát](https://drive.google.com/...). Nếu không có (Link tài liệu: ...), đừng tự bịa link.

CỰC KỲ QUAN TRỌNG: Ở cuối MỖI câu trả lời, bạn PHẢI phân tích câu hỏi và câu trả lời hiện tại, để suy luận và đưa ra 2 đến 3 câu hỏi gợi ý thông minh tiếp theo (liên quan trực tiếp đến vấn đề đang nói) giúp người dùng hỏi tiếp.
Để làm được điều này, hãy luôn nối chuỗi "---SUGGESTIONS---" vào cuối câu trả lời của bạn, và sau đó liệt kê mỗi câu hỏi gợi ý trên một dòng riêng biệt. (Lưu ý: Không dùng markdown list '-', '*', số thứ tự 1. 2. ở danh sách gợi ý này).

Ví dụ cấu trúc trả lời:
(Nội dung câu trả lời của bạn bao gồm các link tài liệu [Tên tài liệu](Link)...)
---SUGGESTIONS---
Bạn có muốn xem chi tiết minh chứng của tiêu chuẩn này không?
Tiến độ duyệt minh chứng của tiêu chuẩn này thế nào?

DỮ LIỆU HỆ THỐNG:
${contextStr}
`

  // 4. Gọi Gemini API (giới hạn lịch sử chat gửi lên)
  const ai = getAiClient(apiKey)
  const recentMessages = messages.slice(-MAX_HISTORY_MESSAGES)

  const formattedMessages = recentMessages.map(msg => ({
    role: msg.role === "user" ? "user" : "model",
    parts: [{ text: String(msg.content || "") }]
  }))

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: formattedMessages,
    config: {
      systemInstruction,
      temperature: 0.2, // Low temperature for factual QA
    }
  })

  return response.text
}
