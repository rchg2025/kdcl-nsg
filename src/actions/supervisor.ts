"use server"

import { prisma } from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { EvidenceStatus } from "@prisma/client"
import { createLog } from "@/actions/log"
import { createNotification } from "@/actions/notification"

async function checkSupervisor() {
  const session = await getServerSession(authOptions)
  if (!session || !["ADMIN", "SUPERVISOR"].includes(session.user.role as string)) {
    throw new Error("Unauthorized")
  }
  return session.user
}

export async function getReviewEvidences() {
  await checkSupervisor()
  
  return await prisma.evidence.findMany({
    select: {
      id: true,
      content: true,
      fileUrl: true,
      documentNumber: true,
      documentDate: true,
      issuedBy: true,
      documentSummary: true,
      status: true,
      rejectReason: true,
      createdAt: true,
      reviewedAt: true,
      updatedAt: true,
      collaborator: { select: { name: true, email: true, department: { select: { name: true } } } },
      criterion: {
        select: {
          name: true,
          standard: {
            select: { name: true, year: true, type: true, programId: true, program: { select: { id: true, name: true } } }
          }
        }
      },
      evidenceItem: { select: { name: true } },
      reviewer: { select: { name: true, email: true } },
      lastUpdater: { select: { name: true, email: true } },
      sharedFrom: {
        select: {
          id: true,
          content: true,
          fileUrl: true,
          criterion: {
            select: { name: true, standard: { select: { name: true, year: true } } }
          }
        }
      },
      _count: { select: { sharedTo: true } },
      evaluations: {
        select: {
          id: true,
          isApproved: true,
          comments: true,
          createdAt: true,
          evaluator: { select: { name: true } }
        },
        orderBy: { createdAt: 'desc' }
      }
    },
    orderBy: [
      { status: 'asc' },
      { createdAt: 'desc' }
    ]
  })
}

export async function getPendingEvidenceCount() {
  try {
    await checkSupervisor()
    return await prisma.evidence.count({
      where: { status: "PENDING" }
    })
  } catch (error) {
    return 0
  }
}

export async function getRejectedEvaluationsCount() {
  try {
    await checkSupervisor()
    const rows = await prisma.$queryRaw<Array<{ count: number }>>`
      SELECT COUNT(*)::int AS count
      FROM "Evidence" e
      WHERE e."status" = 'APPROVED'
        AND (
          SELECT ev."isApproved"
          FROM "Evaluation" ev
          WHERE ev."evidenceId" = e."id"
          ORDER BY ev."createdAt" DESC
          LIMIT 1
        ) = false
    `
    return rows[0]?.count ?? 0
  } catch {
    return 0
  }
}

export async function deleteEvidenceAsAdmin(evidenceId: string) {
  const session = await getServerSession(authOptions)
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Không có quyền thực hiện. Chỉ dành cho Quản trị viên.")
  }

  let criterionName = "Không xác định";
  const exv = await prisma.evidence.findUnique({ where: { id: evidenceId }, include: { criterion: true } })
  if (!exv) throw new Error("Không tìm thấy minh chứng.")
  criterionName = exv.criterion.name;

  await prisma.evidence.delete({
    where: { id: evidenceId }
  })
  
  await createLog("DELETE", "Xóa minh chứng", `Admin đã xóa minh chứng của tiêu chuẩn: ${criterionName}`)
  
  revalidatePath("/supervisor/review")
  revalidatePath("/collaborator/evidence")
  revalidatePath("/investigator/evidence")
}

const statusLabels: Record<string, string> = {
  APPROVED: "Đã duyệt",
  REJECTED: "Không đạt",
  PENDING: "Chờ duyệt",
  REVIEWING: "Đang xem xét"
}

export async function updateEvidenceStatus(evidenceId: string, status: EvidenceStatus, rejectReason?: string) {
  const reviewer = await checkSupervisor()

  const evidence = await prisma.evidence.findUnique({
    where: { id: evidenceId },
    include: { criterion: { include: { standard: true } } }
  })

  if (!evidence) throw new Error("Không tìm thấy minh chứng")

  // Require reason when rejecting
  if (status === "REJECTED" && !rejectReason?.trim()) {
    throw new Error("Vui lòng nhập lý do không đạt")
  }

  await prisma.evidence.update({
    where: { id: evidenceId },
    data: {
      status,
      rejectReason: status === "REJECTED" ? rejectReason?.trim() : null,
      reviewerId: reviewer.id,
      reviewedAt: new Date()
    }
  })

  // Auto-sync logic
  if (status === "APPROVED" && evidence.evidenceItemId) {
    const linkedItems = await prisma.evidenceItem.findMany({
      where: { sharedFromId: evidence.evidenceItemId }
    })
    
    for (const item of linkedItems) {
      const existing = await prisma.evidence.findFirst({
        where: { evidenceItemId: item.id, sharedFromId: evidence.id }
      })
      if (!existing) {
        await prisma.evidence.create({
          data: {
            criterionId: item.criterionId,
            evidenceItemId: item.id,
            collaboratorId: evidence.collaboratorId,
            status: "APPROVED",
            sharedFromId: evidence.id,
            content: evidence.content,
            fileUrl: evidence.fileUrl,
            reviewerId: reviewer.id,
            reviewedAt: new Date()
          }
        })
      }
    }
  }

  // Create notification for the collaborator
  const criterionLabel = `${evidence.criterion.standard.name} > ${evidence.criterion.name}`
  const notifTitle = status === "APPROVED"
    ? "✅ Minh chứng Đạt"
    : status === "REJECTED"
      ? "❌ Minh chứng bị Không đạt"
      : `📋 Minh chứng ${statusLabels[status] || status}`

  let notifMessage = `Minh chứng cho "${criterionLabel}" đã được cập nhật sang trạng thái: ${statusLabels[status]}.`
  if (status === "REJECTED" && rejectReason) {
    notifMessage += ` Lý do: ${rejectReason.trim()}`
  }
  notifMessage += ` (Duyệt bởi: ${reviewer.name || reviewer.email})`

  await createNotification(
    evidence.collaboratorId,
    notifTitle,
    notifMessage,
    `EVIDENCE_${status}`,
    `/collaborator/evidence#ev-${evidence.id}`
  )

  await createLog("UPDATE", "Duyệt nội bộ (Supervisor)", `Duyệt trạng thái Tiêu chuẩn: ${evidence.criterion.name} sang: ${status}${rejectReason ? ` | Lý do: ${rejectReason}` : ""}`)

  revalidatePath("/supervisor/review")
  revalidatePath("/collaborator/evidence")
  revalidatePath("/investigator/evidence")
}
