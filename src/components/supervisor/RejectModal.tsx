import React from "react"
import { XCircle } from "lucide-react"

export default function RejectModal({
  rejectModalId,
  setRejectModalId,
  rejectReason,
  setRejectReason,
  confirmReject,
}: any) {
  if (!rejectModalId) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white dark:bg-slate-900 w-full max-w-[800px] rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center">
            <XCircle size={20} className="text-red-500" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-[var(--foreground)]">Không đạt Minh chứng</h3>
            <p className="text-xs text-slate-500">Nhập lý do để CTV biết cần sửa gì</p>
          </div>
        </div>
        <div className="p-6 space-y-4">
          <div>
            <label className="block text-sm font-semibold mb-2 text-[var(--foreground)]">Lý do không đạt <span className="text-red-500">*</span></label>
            <textarea
              value={rejectReason}
              onChange={e => setRejectReason(e.target.value)}
              className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:border-red-400 focus:ring-1 focus:ring-red-400 min-h-[100px] text-sm"
              placeholder="Ví dụ: Thiếu tài liệu chứng minh, cần bổ sung biên bản họp..."
              autoFocus
            />
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => { setRejectModalId(null); setRejectReason("") }}
              className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-medium transition-colors"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={confirmReject}
              disabled={!rejectReason.trim()}
              className="flex-1 py-2.5 bg-red-500 hover:bg-red-600 text-white rounded-xl font-medium transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <XCircle size={16} /> Xác nhận Không đạt
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
