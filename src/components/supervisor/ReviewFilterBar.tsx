import React from "react"
import { Filter, Search } from "lucide-react"
import { smartSearch } from "@/lib/utils"

export default function ReviewFilterBar({
  searchUser, setSearchUser,
  searchDepartment, setSearchDepartment,
  startDate, setStartDate,
  endDate, setEndDate,
  statusFilter, setStatusFilter,
  filterYear, setFilterYear,
  filterType, setFilterType,
  filterProgramId, setFilterProgramId,
  searchProgramName, setSearchProgramName,
  showProgramDropdown, setShowProgramDropdown,
  programs,
  departments,
  listAvailableYears,
  setCurrentPage
}: any) {
  return (
    <div className="glass p-5 rounded-2xl border border-slate-200 dark:border-slate-800">
      <h3 className="text-sm font-bold flex items-center gap-2 mb-4 text-[var(--foreground)]">
        <Filter size={18} /> Bộ lọc tìm kiếm nâng cao
      </h3>
      <div className="flex flex-wrap gap-4 items-end">
        <div className="flex-1 min-w-[200px]">
          <label className="text-xs font-semibold text-slate-500 mb-1.5 block">Tìm kiếm</label>
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input 
              type="text" 
              value={searchUser} 
              onChange={e => { setSearchUser(e.target.value); setCurrentPage(1); }} 
              placeholder="Tên NV, Email, Tên tiêu chuẩn, Tên minh chứng..." 
              className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl outline-none focus:border-indigo-500 text-sm" 
            />
          </div>
        </div>
        <div className="w-[120px]">
           <label className="text-xs font-semibold text-slate-500 mb-1.5 block">Năm</label>
           <select value={filterYear} onChange={e => { setFilterYear(e.target.value); setCurrentPage(1); }} className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl outline-none focus:border-indigo-500 text-sm">
             <option value="ALL">Tất cả</option>
             {listAvailableYears.map((y: any) => <option key={y} value={y.toString()}>{y}</option>)}
           </select>
        </div>
        <div className="w-[180px]">
           <label className="text-xs font-semibold text-slate-500 mb-1.5 block">Trạng thái</label>
           <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setCurrentPage(1); }} className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl outline-none focus:border-indigo-500 text-sm">
             <option value="ALL">Tất cả trạng thái</option>
             <option value="PENDING">Chờ duyệt</option>
             <option value="REVIEWING">Đang xem xét</option>
             <option value="APPROVED">Đạt (Phê duyệt)</option>
             <option value="REJECTED">Không đạt</option>
           </select>
        </div>
        <div className="w-[180px]">
           <label className="text-xs font-semibold text-slate-500 mb-1.5 block">Loại kiểm định</label>
           <select value={filterType} onChange={e => { setFilterType(e.target.value); setFilterProgramId(""); setSearchProgramName(""); setCurrentPage(1); }} className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl outline-none focus:border-indigo-500 text-sm">
             <option value="ALL">Tất cả các loại</option>
             <option value="INSTITUTIONAL">Kiểm định Trường</option>
             <option value="PROGRAM">Kiểm định Ngành đào tạo</option>
           </select>
        </div>
        {filterType === "PROGRAM" && (
          <div className="w-[220px] relative">
            <label className="text-xs font-semibold text-slate-500 mb-1.5 block">Ngành đào tạo</label>
            <input 
              type="text"
              value={searchProgramName}
              onChange={e => {
                setSearchProgramName(e.target.value);
                setFilterProgramId("");
                setShowProgramDropdown(true);
                setCurrentPage(1);
              }}
              onFocus={() => setShowProgramDropdown(true)}
              onBlur={() => setTimeout(() => setShowProgramDropdown(false), 200)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl outline-none focus:border-indigo-500 text-sm"
              placeholder="Tra cứu ngành học..."
            />
            {showProgramDropdown && (
              <div className="absolute z-10 w-[300px] left-0 mt-1 max-h-60 overflow-auto bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl">
                {programs.filter((p:any) => smartSearch(p.name, searchProgramName) > 0).length === 0 ? (
                  <div className="p-3 text-sm text-slate-500 text-center">Không tìm thấy ngành</div>
                ) : (
                  programs.filter((p:any) => smartSearch(p.name, searchProgramName) > 0)
                    .map((_item: any) => ({ _item, _score: smartSearch(_item.name, searchProgramName) }))
                    .sort((a: any, b: any) => b._score - a._score)
                    .map((obj: any) => obj._item)
                    .map((p:any) => (
                    <div 
                      key={p.id} 
                      onClick={() => {
                        setFilterProgramId(p.id);
                        setSearchProgramName(p.name);
                        setShowProgramDropdown(false);
                        setCurrentPage(1);
                      }}
                      className={`p-3 text-sm cursor-pointer border-b border-slate-100 dark:border-slate-700/50 last:border-0 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors ${filterProgramId === p.id ? 'bg-indigo-50 dark:bg-indigo-900/30 text-[var(--primary)] font-semibold' : ''}`}
                    >
                      {p.name}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}
        {departments.length > 0 && (
           <div className="w-[200px]">
             <label className="text-xs font-semibold text-slate-500 mb-1.5 block">Đơn vị / Phòng ban</label>
             <select value={searchDepartment} onChange={e => { setSearchDepartment(e.target.value); setCurrentPage(1); }} className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl outline-none focus:border-indigo-500 text-sm">
               <option value="ALL">Tất cả đơn vị</option>
               {departments.map((dept: any) => <option key={dept} value={dept}>{dept}</option>)}
             </select>
           </div>
        )}
        <div className="w-auto flex items-center gap-2">
          <div>
            <label className="text-xs font-semibold text-slate-500 mb-1.5 block">Từ ngày</label>
            <input type="date" value={startDate} onChange={e => { setStartDate(e.target.value); setCurrentPage(1); }} className="w-[130px] px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl outline-none focus:border-indigo-500 text-sm" />
          </div>
          <div className="pt-6 text-slate-400">-</div>
          <div>
            <label className="text-xs font-semibold text-slate-500 mb-1.5 block">Đến ngày</label>
            <input type="date" value={endDate} onChange={e => { setEndDate(e.target.value); setCurrentPage(1); }} className="w-[130px] px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl outline-none focus:border-indigo-500 text-sm" />
          </div>
        </div>
      </div>
    </div>
  )
}
