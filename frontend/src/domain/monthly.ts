import { listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  MONTHLY_LEDGER_MODULE,
  hasFlowArea,
  hasVelocity,
  isMeasurementComplete,
  measurementState,
  numericValue,
} from '@/domain/flow'

// 台账依据字段与取值在 flow 模块定义，这里沿用同一口径。
const LEDGER_BASIS = { formal: '正式', provisional: '临时', pending: '待补' } as const
const LEDGER_BASIS_FIELD = '统计依据'

export const MODULE = 'monthly'
export const ENTITY = '监测月报'
export const NAME = '监测月报'
export const OPERATION_TERM = "提交月报"
export const FIELDS = ["统计月份", "流域名称", "达标率", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["统计月份", "流域名称", "达标率"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"提交月报": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export const FLOW_LEDGER_MODULE = MONTHLY_LEDGER_MODULE

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

function registrationOf(row: EntryRow): string {
  return String(row['登记编号'] ?? '').trim() || String(row['断面编号'] ?? '').trim()
}

/** 动作前置校验：依据范围还没核实的流量，月报不能生成。 */
export function validateAction(action: string, _row: EntryRow): string | null {
  if (action !== OPERATION_TERM) return null
  const unresolved = unresolvedFlowBasis()
  if (unresolved.length) {
    // 未核实的流量不能直接计入月报，也不能被当成零值。
    return `流量依据有效范围未确认（${unresolved.join('、')}）：请先领取临时资料或保留待补资料`
  }
  return null
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

// === 流量依据与月报台账 ===

/** 台账行（按登记编号唯一，兼容已有编号，补录/并发提交只生效一次）。 */
export function ledgerRows(): EntryRow[] {
  return listRows(MONTHLY_LEDGER_MODULE)
}

/** 台账行以登记编号唯一：已有同号记录时在原行上补录，并清掉历史遗留的重复项。 */
function dedupeLedger(rows: EntryRow[], registration: string, entry: EntryRow, keepIndex: number): EntryRow[] {
  const next: EntryRow[] = []
  rows.forEach((row, index) => {
    if (registrationOf(row) !== registration) {
      next.push(row)
    } else if (index === keepIndex) {
      next.push(entry)
    }
    // 其余同号重复行直接丢弃，补录/并发提交只保留一条。
  })
  return next
}

/** 有有效流速但缺过流面积、且尚未领取临时依据或保留待补资料的登记号。 */
export function unresolvedFlowBasis(): string[] {
  const decided = new Set(ledgerRows().map((row) => registrationOf(row)))
  return listRows('flow')
    .filter((row) => row.status !== '已撤回' && hasVelocity(row) && !hasFlowArea(row))
    .map((row) => registrationOf(row))
    .filter((registration) => registration && !decided.has(registration))
}

export type FlowBasisRow = {
  registration: string
  sectionCode: string
  velocity: string
  area: string
  flowRate: number | null
  state: string
  basis: string
  status: string
  /** 来源：流量清单中的测定，或只在月报台账里的历史登记号。 */
  source: 'flow' | 'ledger'
  claimableProvisional: boolean
  confirmed: boolean
}

/**
 * 流量清单与月报台账对齐后的依据清单。
 * 面积缺失时仍保留实际取得的流速，流量记为待确认而不是 0。
 */
export function listFlowBasis(): FlowBasisRow[] {
  const ledger = ledgerRows()
  const flows = listRows('flow')
  const ledgerByRegistration = new Map(ledger.map((row) => [registrationOf(row), row]))
  const registrations = new Set<string>()
  const result: FlowBasisRow[] = []

  for (const flow of flows) {
    const registration = registrationOf(flow)
    if (!registration) continue
    registrations.add(registration)
    const velocity = numericValue(flow['流速读数'])
    const area = numericValue(flow['过流面积'])
    const rate = isMeasurementComplete(flow) ? velocity! * area! : null
    const entry = ledgerByRegistration.get(registration)
    result.push({
      registration,
      sectionCode: String(flow['断面编号'] ?? ''),
      velocity: velocity !== null ? String(velocity) : '',
      area: area !== null ? String(area) : '',
      flowRate: rate,
      state: measurementState(flow),
      basis: String(entry?.[LEDGER_BASIS_FIELD] ?? ''),
      status: String(flow.status ?? ''),
      source: 'flow',
      // 只有尚未入账（既没领取临时依据、也没保留待补、更不是正式）时才可领取。
      claimableProvisional: flow.status !== '已撤回'
        && velocity !== null
        && area === null
        && String(entry?.[LEDGER_BASIS_FIELD] ?? '') === '',
      confirmed: flow.status === '已确认' && rate !== null,
    })
  }

  // 台账里有、流量清单里没有的登记号也要保留，不能凭空丢项。
  for (const entry of ledger) {
    const registration = registrationOf(entry)
    if (!registration || registrations.has(registration)) continue
    const velocity = numericValue(entry['流速读数'])
    const area = numericValue(entry['过流面积'])
    result.push({
      registration,
      sectionCode: String(entry['断面编号'] ?? ''),
      velocity: velocity !== null ? String(velocity) : '',
      area: area !== null ? String(area) : '',
      flowRate: numericValue(entry['流量']),
      state: area !== null ? '完整' : (velocity !== null ? '仅有流速' : '缺少流速'),
      basis: String(entry[LEDGER_BASIS_FIELD] ?? ''),
      status: String(entry.status ?? ''),
      source: 'ledger',
      claimableProvisional: false,
      confirmed: String(entry[LEDGER_BASIS_FIELD] ?? '') === LEDGER_BASIS.formal,
    })
  }
  return result
}

/** 打开月报时的核对：此刻哪些登记号可领取临时资料、哪些已有正式结果。 */
export function monthlyBasisCheck() {
  const claimable: string[] = []
  const provisional: string[] = []
  const pendingMaterials: string[] = []
  const formal: string[] = []
  for (const item of listFlowBasis()) {
    if (item.basis === LEDGER_BASIS.formal) formal.push(item.registration)
    else if (item.basis === LEDGER_BASIS.pending) pendingMaterials.push(item.registration)
    else if (item.basis === LEDGER_BASIS.provisional) provisional.push(item.registration)
    else if (item.claimableProvisional) claimable.push(item.registration)
  }
  return { claimable, provisional, pendingMaterials, formal, unresolved: unresolvedFlowBasis() }
}

/** 月度统计选择「只含有效流速的临时依据」。 */
export function acceptTemporaryFlowBasis(registration: string): EntryRow | null {
  return claimFlowBasis(registration, LEDGER_BASIS.provisional)
}

/** 月度统计选择「保留待补资料」，等补录面积并确认整笔流量。 */
export function retainPendingFlowBasis(registration: string): EntryRow | null {
  return claimFlowBasis(registration, LEDGER_BASIS.pending)
}

function claimFlowBasis(registration: string, basis: string): EntryRow | null {
  const flow = listRows('flow').find((row) => registrationOf(row) === registration.trim())
  if (!flow || flow.status === '已撤回' || !hasVelocity(flow) || hasFlowArea(flow)) return null
  return writeLedger(flow, basis)
}

/** 按登记编号 upsert 台账；已有正式记录的编号不被临时依据覆盖。 */
export function writeLedger(flowRow: EntryRow, basis: string): EntryRow {
  const registration = registrationOf(flowRow)
  const velocity = numericValue(flowRow['流速读数'])
  const area = numericValue(flowRow['过流面积'])
  const existing = ledgerRows().find((row) => registrationOf(row) === registration)
  const isFormal = basis === LEDGER_BASIS.formal
  const values: Record<string, string> = {
    断面编号: String(flowRow['断面编号'] ?? ''),
    登记编号: registration,
    流速读数: velocity !== null ? String(velocity) : '',
    过流面积: area !== null ? String(area) : '',
    流量: isFormal && velocity !== null && area !== null ? String(velocity * area) : '',
    [LEDGER_BASIS_FIELD]: basis,
    负责人: String(flowRow['负责人'] ?? ''),
    附注: basis === LEDGER_BASIS.provisional
      ? `由流量测定#${flowRow.id}领取临时依据（仅有效流速，过流面积待补）`
      : basis === LEDGER_BASIS.pending
        ? `由流量测定#${flowRow.id}保留待补资料（面积补录确认后再计入正式）`
        : `由流量测定#${flowRow.id}确认回写`,
  }
  const records = listRows(MONTHLY_LEDGER_MODULE)
  const index = records.findIndex((row) => registrationOf(row) === registration)
  const keepFormal = index >= 0
    && String(records[index][LEDGER_BASIS_FIELD] ?? '') === LEDGER_BASIS.formal
    && !isFormal
  if (keepFormal) return records[index]
  const id = index >= 0 ? Number(records[index].id) || index + 1 : Math.max(0, ...records.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    status: '已确认',
    pending: false,
    abnormal: false,
    断面编号: values['断面编号'],
    登记编号: registration,
    流速读数: values['流速读数'],
    过流面积: values['过流面积'],
    流量: values['流量'],
    统计依据: basis,
    负责人: values['负责人'],
    生效版本: `v1.${id}`,
    附注: values['附注'],
  }
  const next = index >= 0
    ? dedupeLedger(records, registration, entry, index)
    : [...records, entry]
  saveRows(MONTHLY_LEDGER_MODULE, next)
  return entry
}

/** 月报汇总的流量口径：正式只算完整测定；临时只记有效流速；待补不记零值。 */
export function flowBasisSummary() {
  const basisRows = listFlowBasis()
  const formal = basisRows.filter((row) => row.basis === LEDGER_BASIS.formal && row.flowRate !== null)
  const provisional = basisRows.filter((row) => row.basis === LEDGER_BASIS.provisional)
  const pending = basisRows.filter((row) => row.basis === LEDGER_BASIS.pending)
  const fluxSum = formal.reduce((total, row) => total + (row.flowRate ?? 0), 0)
  return {
    totalFlows: listRows('flow').length,
    confirmedFlows: listRows('flow').filter((row) => row.status === '已确认').length,
    formalCount: formal.length,
    provisionalCount: provisional.length,
    pendingCount: pending.length,
    formalFlowTotal: formal.length > 0 ? fluxSum : null,
    formalFlowRate: formal.length > 0 ? fluxSum / formal.length : null,
    velocityOnlyCount: basisRows.filter((row) => row.state === '仅有流速').length,
    missingCount: basisRows.filter((row) => row.state === '缺少流速').length,
  }
}

/** 获取月报流域关联的站点（消费者：monthly→station） */
export function getStationsForBasin(basinName: string): EntryRow[] {
  return listRows('station').filter((r) =>
    String(r['所属流域']).includes(basinName)
  )
}

/** 获取月报流域的所有水质记录（消费者：monthly→water） */
export function getWaterRecordsForBasin(basinName: string): EntryRow[] {
  const stations = getStationsForBasin(basinName)
  const stationCodes = stations.map((s) => String(s['站点编号']))
  return listRows('water').filter((r) =>
    stationCodes.some((code) => String(r['采样点位']).includes(code) || String(r['采样点位']).includes(basinName))
  )
}

/** 获取月报流域的超标报警汇总（消费者：monthly→alert） */
export function getAlertSummaryForBasin(basinName: string): { total: number; byProject: Record<string, number> } {
  const stations = getStationsForBasin(basinName)
  const stationCodes = stations.map((s) => String(s['站点编号']))
  const alertRows = listRows('alert')
  const related = alertRows.filter((a) =>
    stationCodes.some((code) =>
      String(a['监测项目']).includes(code) || String(a['附注'] || '').includes(code)
    )
  )
  const byProject: Record<string, number> = {}
  for (const a of related) {
    const proj = String(a['监测项目'] || '未知')
    byProject[proj] = (byProject[proj] || 0) + 1
  }
  return { total: related.length, byProject }
}

/** 月报确认后触发数据审核（写入者：monthly→audit） */
export function createAuditOnMonthlyConfirm(monthlyRow: EntryRow): EntryRow | null {
  if (monthlyRow.status !== '已确认') return null
  const auditRows = listRows('audit')
  const id = Math.max(0, ...auditRows.map((r) => Number(r.id) || 0)) + 1
  const audit: EntryRow = {
    id,
    status: '草稿',
    pending: true,
    abnormal: false,
    审核编号: `AUDIT-${String(id).padStart(4, '0')}`,
    审核结论: '待审核',
    审核日期: new Date().toISOString().slice(0, 10),
    登记编号: `AUDIT-${String(id).padStart(4, '0')}`,
    负责人: String(monthlyRow['负责人'] || '审核组'),
    生效版本: `v1.${id}`,
    附注: `关联监测月报 ${monthlyRow['统计月份']} ${monthlyRow['流域名称']}`,
  }
  saveRows('audit', [...auditRows, audit])
  return audit
}

/** 流域综合月报数据计算（消费者-转换者：monthly→water/alert 汇总） */
export function basinMonthlySummary(basinName: string, month: string) {
  const waterRecs = getWaterRecordsForBasin(basinName)
  const alertSummary = getAlertSummaryForBasin(basinName)
  const stations = getStationsForBasin(basinName)
  const confirmedWater = waterRecs.filter((r) => r.status === '已确认').length

  return {
    basinName,
    month,
    stations: stations.length,
    stationCodes: stations.map((s) => String(s['站点编号'])),
    totalWaterRecords: waterRecs.length,
    confirmedWaterRecords: confirmedWater,
    alertCount: alertSummary.total,
    alertByProject: alertSummary.byProject,
    // 月报汇总里的流量口径与流量清单同源，缺项不计为有效零值。
    flowBasis: flowBasisSummary(),
  }
}
