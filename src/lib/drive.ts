import { google } from "googleapis"
import { Readable } from "stream"
import { prisma } from "@/lib/prisma"

const DRIVE_CACHE_TTL_MS = 60_000
let cachedContext: {
  cacheKey: string
  expiresAt: number
  auth: any
  drive: any
  folderId: string
  driveId?: string
  monthFolderId: string
} | null = null

export async function getDriveClient() {
  const rows = await prisma.systemSetting.findMany({
    where: {
      key: { in: ["GDRIVE_CLIENT_EMAIL", "GDRIVE_PRIVATE_KEY", "GDRIVE_FOLDER_ID"] }
    }
  })
  const map = new Map(rows.map(r => [r.key, r.value]))
  const clientEmail = map.get("GDRIVE_CLIENT_EMAIL")
  const folderId = map.get("GDRIVE_FOLDER_ID")

  let parsedKey = (map.get("GDRIVE_PRIVATE_KEY") || "").trim()
  if (parsedKey.startsWith("{") && parsedKey.endsWith("}")) {
    try {
      const json = JSON.parse(parsedKey)
      if (json.private_key) parsedKey = json.private_key
    } catch {}
  }
  const privateKey = parsedKey.replace(/^"|"$/g, "").replace(/\\n/g, "\n").replace(/\r/g, "")

  if (!clientEmail || !privateKey || !folderId) {
    throw new Error("Chưa cấu hình Google Drive trong Cài đặt hệ thống.")
  }

  const date = new Date()
  const yearStr = date.getFullYear().toString()
  const monthStr = (date.getMonth() + 1).toString().padStart(2, "0")
  const cacheKey = `${clientEmail}:${privateKey.slice(-16)}:${folderId}:${yearStr}-${monthStr}`

  if (cachedContext && cachedContext.cacheKey === cacheKey && cachedContext.expiresAt > Date.now()) {
    return {
      auth: cachedContext.auth,
      drive: cachedContext.drive,
      folderId: cachedContext.folderId,
      driveId: cachedContext.driveId,
      monthFolderId: cachedContext.monthFolderId,
    }
  }

  const auth = new google.auth.GoogleAuth({
    credentials: {
      client_email: clientEmail,
      private_key: privateKey,
    },
    scopes: ["https://www.googleapis.com/auth/drive"],
  })

  const drive = google.drive({ version: "v3", auth })
  const driveId = await getSharedDriveId(drive, folderId)
  const yearFolderId = await getOrCreateFolder(drive, yearStr, folderId, driveId)
  const monthFolderId = await getOrCreateFolder(drive, monthStr, yearFolderId, driveId)

  cachedContext = {
    cacheKey,
    expiresAt: Date.now() + DRIVE_CACHE_TTL_MS,
    auth,
    drive,
    folderId,
    driveId,
    monthFolderId,
  }

  return { auth, drive, folderId, driveId, monthFolderId }
}

// Detect if folderId belongs to a Shared Drive
export async function getSharedDriveId(drive: any, folderId: string): Promise<string | undefined> {
  try {
    const res = await drive.files.get({
      fileId: folderId,
      fields: "driveId",
      supportsAllDrives: true,
    })
    return res.data.driveId || undefined
  } catch {
    return undefined
  }
}

export async function getOrCreateFolder(drive: any, folderName: string, parentId: string, driveId?: string): Promise<string> {
  const query = `mimeType='application/vnd.google-apps.folder' and name='${folderName}' and '${parentId}' in parents and trashed=false`;
  
  const searchParams: any = {
    q: query,
    fields: "files(id)",
    supportsAllDrives: true,
  };
  
  if (driveId) {
    searchParams.includeItemsFromAllDrives = true;
    searchParams.corpora = "drive";
    searchParams.driveId = driveId;
  }

  const res = await drive.files.list(searchParams);
  
  if (res.data.files && res.data.files.length > 0) {
    return res.data.files[0].id!;
  }

  const createParams: any = {
    requestBody: {
      name: folderName,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentId],
    },
    fields: "id",
    supportsAllDrives: true,
  };
  
  const createRes = await drive.files.create(createParams);
  return createRes.data.id!;
}

export async function uploadFileStreamToDrive(bodyStream: Readable, fileName: string, mimeType: string) {
  const { drive, driveId, monthFolderId } = await getDriveClient()

  const requestBody: any = {
    name: fileName,
    parents: [monthFolderId],
  }

  const params: any = {
    requestBody,
    media: { mimeType, body: bodyStream },
    fields: "id, webViewLink",
    supportsAllDrives: true,
  }

  if (driveId) {
    params.includeItemsFromAllDrives = true
  }

  const response = await drive.files.create(params)
  const fileId = response.data.id

  if (fileId) {
    try {
      await drive.permissions.create({
        fileId,
        requestBody: { role: "reader", type: "anyone" },
        supportsAllDrives: true,
      })
    } catch (permErr: any) {
      console.warn("Permission warning (non-fatal):", permErr.message)
    }
  }

  return response.data.webViewLink || `https://drive.google.com/file/d/${fileId}/view`
}

export async function uploadFileToDrive(fileBuffer: Buffer, fileName: string, mimeType: string) {
  const bufferStream = Readable.from(fileBuffer)
  return uploadFileStreamToDrive(bufferStream, fileName, mimeType)
}
