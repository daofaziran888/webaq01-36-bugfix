import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, resetRows, saveRows } from '@/data/local-store'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult } from '@/data/types'
import { domainFor } from '@/domain'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRows(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

function buildEntry(meta: ModuleMeta, values: Record<string, string>, id: number): EntryRow {
  return {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  // 已有同一登记编号时按原记录补录，不重复登记（兼容已有登记号与并发提交）。
  const registration = String(values['登记编号'] ?? '').trim()
  if (registration) {
    const index = rows.findIndex((row) => String(row['登记编号'] ?? '').trim() === registration)
    if (index >= 0) {
      // 先取最新落盘数据再合并：两页同时补录时，后者不会用旧缓存覆盖前者。
      const latest = listRows(key)
      const current = latest.find((row) => String(row['登记编号'] ?? '').trim() === registration)
      if (!current) return { ok: false, message: `登记编号 ${registration} 已被其他页面变更，请重试` }
      const merged = { ...current }
      for (const field of meta.fields) {
        const value = values[field]?.trim()
        // 空白字段不覆盖已登记值，避免一次并发提交把刚补录的数据抹掉。
        // 补录只填有空白的字段；「流速/面积」这类必填值一旦已有就保留，避免两页各写各的。
        if (value && (!String(merged[field] ?? '').trim() || (field !== '流速读数' && field !== '过流面积'))) {
          merged[field] = value
        }
      }
      const at = latest.findIndex((row) => Number(row.id) === Number(current.id))
      saveRows(key, [...latest.slice(0, at), merged, ...latest.slice(at + 1)])
      return { ok: true, message: `${meta.entity}已补录到登记编号 ${registration}` }
    }
  }
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  saveRows(key, [...rows, buildEntry(meta, values, id)])
  return { ok: true, message: `${meta.entity}已登记` }
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  // 模块级动作前置校验：缺项/无效值不得流转，不能被当成有效的零值。
  const guard = meta.guard
  if (guard) {
    const rejected = guard(rows[index], action, rows)
    if (rejected) {
      return { ok: false, message: Array.isArray(rejected) ? rejected.join('；') : rejected }
    }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const entry: EntryRow = {
    ...rows[index],
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const afterAction = (domainFor(key) as { afterAction?: (act: string, row: EntryRow) => string | null }).afterAction
  // 本条记录先落盘，再执行写入其他模块的副作用（例如流量确认回写月报台账），
  // 副作用读取到的就是本次流转后的状态。
  saveRows(key, [...rows.slice(0, index), entry, ...rows.slice(index + 1)])
  const note = afterAction?.(action, entry) ?? null
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」${note ? `；${note}` : ''}` }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  // 流量重置时一并清空月报台账，避免残留旧依据。
  if (key === 'flow') resetRows('flowLedger')
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters)) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}
