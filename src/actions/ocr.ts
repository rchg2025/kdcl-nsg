"use server"

import { prisma } from "@/lib/prisma"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { GoogleGenAI, Type } from "@google/genai"

export interface OcrExtractionResult {
  documentNumber?: string
  documentDate?: string
  issuedBy?: string
  documentSummary?: string
  suggestedContent?: string
  // Suggested classification
  suggestedStandardId?: string
  suggestedStandardName?: string
  suggestedStandardYear?: number
  suggestedCriterionId?: string
  suggestedCriterionName?: string
  suggestedEvidenceItemId?: string
  suggestedEvidenceItemName?: string
  confidenceScore?: number
  reasoning?: string
}

export async function processDocumentOcrAction(formData: FormData): Promise<{
  data?: OcrExtractionResult
  error?: string
}> {
  try {
    const session = await getServerSession(authOptions)
    if (!session) {
      return { error: "Bạn chưa đăng nhập hoặc phiên làm việc đã hết hạn." }
    }

    const file = formData.get("file") as File
    if (!file || !file.name) {
      return { error: "Không tìm thấy tệp tài liệu để phân tích." }
    }
    if (file.size > 10 * 1024 * 1024) {
      return { error: "Tệp tài liệu vượt quá giới hạn 10MB để quét OCR." }
    }

    // 1. Get Gemini API Key from SystemSettings or environment
    const settingsRecords = await prisma.systemSetting.findMany({
      where: {
        key: {
          in: ['CHATBOT_API_KEY', 'GEMINI_API_KEY']
        }
      }
    })
    const settings: Record<string, string> = {}
    settingsRecords.forEach(s => settings[s.key] = s.value)

    const apiKey = settings['CHATBOT_API_KEY'] || settings['GEMINI_API_KEY'] || process.env.GEMINI_API_KEY
    if (!apiKey) {
      return { error: "Hệ thống chưa được cấu hình Gemini API Key. Vui lòng liên hệ Quản trị viên." }
    }

    // 2. Read File buffer and convert to base64
    const bytes = await file.arrayBuffer()
    const buffer = Buffer.from(bytes)
    const base64Data = buffer.toString("base64")
    const mimeType = file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/jpeg")

    // 3. Query all available Standards, Criteria, and EvidenceItems for semantic matching context
    const standards = await prisma.standard.findMany({
      select: {
        id: true,
        year: true,
        type: true,
        name: true,
        description: true,
        criteria: {
          select: {
            id: true,
            name: true,
            description: true,
            items: {
              select: { id: true, name: true, description: true }
            }
          }
        }
      },
      orderBy: [{ year: 'desc' }, { name: 'asc' }]
    })

    // Build concise taxonomy catalog for AI to select from
    const truncate = (s?: string | null) => (s && s.length > 150 ? s.slice(0, 150) + "..." : s)
    const taxonomyCatalog = standards.map(std => ({
      standardId: std.id,
      year: std.year,
      type: std.type,
      name: std.name,
      description: truncate(std.description),
      criteria: std.criteria.map(c => ({
        criterionId: c.id,
        name: c.name,
        description: truncate(c.description),
        items: c.items.map(it => ({
          itemId: it.id,
          name: it.name,
          description: truncate(it.description)
        }))
      }))
    }))

    const catalogJson = JSON.stringify(taxonomyCatalog)

    // 4. Call Gemini 2.5 Flash with Multimodal and Structured Output
    const ai = new GoogleGenAI({ apiKey })

    const prompt = `
Bạn là chuyên gia phân tích văn bản hành chính và đảm bảo chất lượng giáo dục (QA/KĐCL).
Nhiệm vụ của bạn là:
1. Đọc nội dung tệp tài liệu đính kèm (ảnh quét hoặc file PDF văn bản).
2. Trích xuất chính xác các thông tin thể thức văn bản hành chính Việt Nam (theo Nghị định 30/2020/NĐ-CP):
   - documentNumber: Số và ký hiệu văn bản (Ví dụ: "123/QĐ-CĐNSG", "45/KH-NSG", "08/TB-BGH", "789/BC-NSG"). Nếu không có thì để trống.
   - documentDate: Ngày tháng năm ban hành văn bản (Ví dụ: "15/08/2024", "20/11/2023"). Nếu không có thì để trống.
   - issuedBy: Cơ quan / Đơn vị / Chức vụ người ký ban hành (Ví dụ: "Hiệu trưởng", "Hội đồng trường", "Phòng Đào tạo", "TS. Nguyễn Văn A").
   - documentSummary: Trích yếu nội dung văn bản (Ví dụ: "Về việc ban hành Quy chế đào tạo theo hệ thống tín chỉ năm học 2024-2025").
   - suggestedContent: Một đoạn văn bản ngắn (2-3 câu) tóm tắt nội dung chính và gợi ý làm nội dung báo cáo giải trình minh chứng phù hợp cho hồ sơ kiểm định.

3. Dựa trên nội dung tài liệu, hãy đối chiếu với DANH MỤC TIÊU CHÍ KIỂM ĐỊNH (Taxonomy Catalog) dưới đây để phân loại và gợi ý:
   - suggestedStandardId: ID của Tiêu chuẩn phù hợp nhất từ catalog (hoặc để trống nếu không khớp)
   - suggestedStandardName: Tên Tiêu chuẩn
   - suggestedStandardYear: Năm của Tiêu chuẩn
   - suggestedCriterionId: ID của Tiêu chí con phù hợp nhất từ catalog (hoặc để trống nếu không khớp)
   - suggestedCriterionName: Tên Tiêu chí con
   - suggestedEvidenceItemId: ID của Yêu cầu/Danh mục minh chứng (EvidenceItem) phù hợp nhất nếu có
   - suggestedEvidenceItemName: Tên Yêu cầu/Danh mục minh chứng
   - confidenceScore: Độ tin cậy của việc phân loại (từ 0 đến 100)
   - reasoning: Lý do ngắn gọn (1-2 câu) vì sao tài liệu này phù hợp với tiêu chuẩn/tiêu chí được gợi ý.

DANH MỤC TIÊU CHÍ KIỂM ĐỊNH HIỆN CÓ:
${catalogJson}
`

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          role: "user",
          parts: [
            { text: prompt },
            {
              inlineData: {
                data: base64Data,
                mimeType: mimeType
              }
            }
          ]
        }
      ],
      config: {
        temperature: 0.1,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            documentNumber: { type: Type.STRING, description: "Số hiệu văn bản, ví dụ: 45/QĐ-CĐNSG" },
            documentDate: { type: Type.STRING, description: "Ngày ban hành văn bản, ví dụ: 15/08/2024" },
            issuedBy: { type: Type.STRING, description: "Cơ quan/Người ban hành văn bản" },
            documentSummary: { type: Type.STRING, description: "Trích yếu nội dung văn bản" },
            suggestedContent: { type: Type.STRING, description: "Tóm tắt giải trình minh chứng gợi ý" },
            suggestedStandardId: { type: Type.STRING, description: "ID tiêu chuẩn" },
            suggestedStandardName: { type: Type.STRING, description: "Tên tiêu chuẩn" },
            suggestedStandardYear: { type: Type.INTEGER, description: "Năm tiêu chuẩn" },
            suggestedCriterionId: { type: Type.STRING, description: "ID tiêu chí" },
            suggestedCriterionName: { type: Type.STRING, description: "Tên tiêu chí" },
            suggestedEvidenceItemId: { type: Type.STRING, description: "ID danh mục minh chứng con" },
            suggestedEvidenceItemName: { type: Type.STRING, description: "Tên danh mục minh chứng con" },
            confidenceScore: { type: Type.NUMBER, description: "Độ tin cậy từ 0-100" },
            reasoning: { type: Type.STRING, description: "Lý do gợi ý tiêu chí" }
          },
          required: [
            "documentNumber",
            "documentDate",
            "issuedBy",
            "documentSummary",
            "suggestedContent"
          ]
        }
      }
    })

    const rawText = response.text
    if (!rawText) {
      return { error: "AI không trả về kết quả phân tích." }
    }

    const parsed: OcrExtractionResult = JSON.parse(rawText)
    return { data: parsed }
  } catch (err: any) {
    console.error("processDocumentOcrAction error:", err)
    return { error: err.message || "Đã xảy ra lỗi khi AI quét và phân tích tài liệu." }
  }
}
