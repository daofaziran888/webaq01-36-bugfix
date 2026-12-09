/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  /** 登记表单必填字段；缺省时取前三个字段。 */
  requiredFields?: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  /** 动作前置校验：不满足时整笔记录不能流转（不把缺失项当成有效值）。 */
  guard?: (row: EntryRow, action: string, rows: EntryRow[]) => string | string[] | null
  /** 动作前置校验文案（供模块侧判断，例如月报确认前的有效范围核实）。 */
  confirmNotice?: string
  metrics: string[]
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

export type ActionResult = {
  ok: boolean
  message: string
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}
