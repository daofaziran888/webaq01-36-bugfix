import { listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

export const MODULE = 'flow'
export const ENTITY = '流量测定'
export const NAME = '流量测定'
export const OPERATION_TERM = "测定流量"
export const FIELDS = ["断面编号", "流速读数", "过流面积", "登记编号", "负责人", "生效版本", "附注"]
// 登记时允许先记流速、后补过流面积；缺面积不能直接确认整笔流量。
export const REQUIRED_FIELDS = ["断面编号", "流速读数"]
export const CONFIRM_REQUIRED_FIELDS = ["断面编号", "流速读数", "过流面积"]
// 只有数值字段需要在确认时校验是否为有效数字；断面编号是文本键。
export const NUMERIC_FIELDS = ["流速读数", "过流面积"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"测定流量": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

// 月报台账：每条流量测定以登记编号为唯一键回写，补录和并发提交都只保留一条。
export const MONTHLY_LEDGER_MODULE = 'flowLedger'
export const LEDGER_BASIS_FIELD = '统计依据'
export const LEDGER_BASIS = {
  formal: '正式',
  provisional: '临时',
  pending: '待补',
} as const

export type MeasurementState = '完整' | '仅有流速' | '缺少流速'

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !String(values[field] ?? '').trim())
}

/** 数值字段：空串、缺项、非数字都不算有效值，尤其不能当成 0。 */
export function numericValue(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  if (!text) return null
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : null
}

export function hasVelocity(row: EntryRow): boolean {
  return numericValue(row['流速读数']) !== null
}

export function hasFlowArea(row: EntryRow): boolean {
  return numericValue(row['过流面积']) !== null
}

export function isMeasurementComplete(row: EntryRow): boolean {
  return hasVelocity(row) && hasFlowArea(row)
}

/** 测定状态：完整 / 仅有流速（面积待补） / 缺少流速。 */
export function measurementState(row: EntryRow): MeasurementState {
  if (!hasVelocity(row)) return '缺少流速'
  if (!hasFlowArea(row)) return '仅有流速'
  return '完整'
}

/** 确认整笔流量前的字段判定：缺项或非数值都要退回，不能只凭状态改成已确认。 */
export function validateForConfirmation(row: EntryRow): string[] {
  const missing = CONFIRM_REQUIRED_FIELDS.filter((field) => !String(row[field] ?? '').trim())
  const invalid = CONFIRM_REQUIRED_FIELDS
    .filter((field) => String(row[field] ?? '').trim() && !missing.includes(field))
    .filter((field) => NUMERIC_FIELDS.includes(field) && numericValue(row[field]) === null)
  return [...missing, ...invalid]
}

/** 动作前置校验（local-service 在状态流转前调用）。 */
export function validateAction(action: string, row: EntryRow): string | null {
  if (action === OPERATION_TERM) {
    const invalid = validateForConfirmation(row)
    if (invalid.length) {
      return `断面 ${String(row['断面编号'] ?? '')} 缺少有效字段：${invalid.join('、')}，不能确认整笔流量`
    }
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

// === 跨模块业务逻辑 ===

/** 计算断面实际流量（流速×过流面积）。任一字段缺失都返回 null，绝不以 0 代替。 */
export function calculateFlowRate(flowRow: EntryRow): number | null {
  const velocity = numericValue(flowRow['流速读数'])
  const area = numericValue(flowRow['过流面积'])
  if (velocity === null || area === null) return null
  return velocity * area
}

/** 获取断面关联的水质记录（消费者：flow→water） */
export function getWaterRecordsForSection(sectionCode: string): EntryRow[] {
  return listRows('water').filter((r) =>
    String(r['采样点位']).includes(sectionCode.substring(0, 5))
  )
}

/** 获取断面关联的底泥记录（消费者：flow→sediment） */
export function getSedimentRecordsForSection(sectionCode: string): EntryRow[] {
  return listRows('sediment').filter((r) =>
    String(r['断面编号']).includes(sectionCode.substring(0, 5))
  )
}

/** 流量确认时生成月报统计贡献（写入者：flow→monthly 数据中转）。
 *  dataPoints 只统计真正算出流量的有效记录，面积缺失的记录单独列为待补。 */
export function flowContributionToMonthly(sectionCode: string): {
  sectionCode: string
  flowRate: number | null
  dataPoints: number
  confirmedFlows: number
  pendingMaterials: number
  velocityReadings: number
  basis: '正式' | '临时' | '无'
} {
  const flows = listRows('flow').filter((r) => String(r['断面编号']).includes(sectionCode))
  const confirmed = flows.filter((r) => r.status === '已确认')
  let sumRate = 0, count = 0
  for (const f of confirmed) {
    const rate = calculateFlowRate(f)
    if (rate !== null) { sumRate += rate; count++ }
  }
  const velocityReadings = flows.filter((r) => hasVelocity(r) && r.status !== '已撤回').length
  const pendingMaterials = flows.filter((r) => !isMeasurementComplete(r) && r.status !== '已撤回').length
  return {
    sectionCode,
    flowRate: count > 0 ? sumRate / count : null,
    dataPoints: count,
    confirmedFlows: confirmed.length,
    pendingMaterials,
    velocityReadings,
    basis: count > 0 ? '正式' : (velocityReadings > 0 ? '临时' : '无'),
  }
}

/** 断面综合监测快照（消费者-转换者：flow→water/sediment 聚合）。
 *  没有有效流量时均值为 null，避免把缺测当成 0。 */
export function sectionMonitoringSnapshot(sectionCode: string) {
  const flows = listRows('flow').filter((r) => String(r['断面编号']).includes(sectionCode))
  const waterCount = getWaterRecordsForSection(sectionCode).length
  const sedimentCount = getSedimentRecordsForSection(sectionCode).length
  const rates = flows.map(calculateFlowRate).filter((r): r is number => r !== null)
  return {
    sectionCode,
    flowRecords: flows.length,
    confirmedFlows: flows.filter((r) => r.status === '已确认').length,
    validFlowReadings: rates.length,
    avgFlowRate: rates.length > 0 ? rates.reduce((a, b) => a + b, 0) / rates.length : null,
    velocityOnlyRecords: flows.filter((r) => measurementState(r) === '仅有流速').length,
    waterRecords: waterCount,
    sedimentRecords: sedimentCount,
  }
}

// === 月报台账回写 ===

function ledgerRegistration(row: EntryRow): string {
  return String(row['登记编号'] ?? '').trim() || String(row['断面编号'] ?? '').trim()
}

function buildLedgerEntry(
  values: Record<string, string | number>,
  existing: EntryRow | null,
  nextId: number,
): EntryRow {
  const base: EntryRow = existing ?? {
    id: nextId,
    status: '已确认',
    pending: false,
    abnormal: false,
    断面编号: '',
    登记编号: '',
    流速读数: '',
    过流面积: '',
    流量: '',
    统计依据: '',
    负责人: '',
    生效版本: `v1.${nextId}`,
    附注: '',
  }
  return {
    ...base,
    ...Object.fromEntries(
      Object.entries(values).filter(([, value]) => String(value ?? '').trim() !== ''),
    ),
    status: '已确认',
    pending: false,
    abnormal: false,
  }
}

/** 按登记编号 upsert 台账行；并发/重复提交同一编号只保留一条。 */
export function upsertMonthlyLedger(
  values: Record<string, string | number>,
  options: { allowFormalDowngrade?: boolean } = {},
): EntryRow {
  const rows = listRows(MONTHLY_LEDGER_MODULE)
  const registration = String(values['登记编号'] ?? '').trim()
  const index = registration
    ? rows.findIndex((row) => String(row['登记编号'] ?? '').trim() === registration)
    : -1
  const existing = index >= 0 ? rows[index] : null
  // 已经按正式流量入账的编号，不允许被临时/待补提交覆盖降级。
  if (
    existing &&
    !options.allowFormalDowngrade &&
    String(existing[LEDGER_BASIS_FIELD] ?? '') === LEDGER_BASIS.formal &&
    String(values[LEDGER_BASIS_FIELD] ?? '') !== LEDGER_BASIS.formal
  ) {
    return existing
  }
  const nextId = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry = buildLedgerEntry(values, existing, nextId)
  // 同一登记编号在台账里只保留一条：在原行位置替换，历史重复项一并清掉。
  const next: EntryRow[] = []
  rows.forEach((row, i) => {
    if (String(row['登记编号'] ?? '').trim() !== registration) next.push(row)
    else if (i === index) next.push(entry)
  })
  if (index < 0) next.push(entry)
  saveRows(MONTHLY_LEDGER_MODULE, next)
  return entry
}

/** 已确认测定回写月报台账：只有完整测定记为正式，缺面积记临时并保留流速依据。 */
export function recordFlowConfirmationInMonthlyLedger(flowRow: EntryRow): EntryRow | null {
  if (flowRow.status !== '已确认') return null
  const registration = ledgerRegistration(flowRow)
  if (!registration) return null
  const velocity = numericValue(flowRow['流速读数'])
  const area = numericValue(flowRow['过流面积'])
  const rate = calculateFlowRate(flowRow)
  const basis = rate !== null ? LEDGER_BASIS.formal : (velocity !== null ? LEDGER_BASIS.provisional : LEDGER_BASIS.pending)
  return upsertMonthlyLedger({
    断面编号: String(flowRow['断面编号'] ?? ''),
    登记编号: registration,
    流速读数: velocity !== null ? String(velocity) : '',
    过流面积: area !== null ? String(area) : '',
    流量: rate !== null ? String(rate) : '',
    [LEDGER_BASIS_FIELD]: basis,
    负责人: String(flowRow['负责人'] ?? ''),
    附注: `由流量测定#${flowRow.id}确认回写`,
  }, { allowFormalDowngrade: true })
}

/** 月度统计选择「只含有效流速的临时依据」。 */
export function claimProvisionalFlowBasis(registration: string): EntryRow | null {
  const flow = findFlowByRegistration(registration)
  if (!flow || !hasVelocity(flow) || hasFlowArea(flow)) return null
  return upsertMonthlyLedger({
    断面编号: String(flow['断面编号'] ?? ''),
    登记编号: registration,
    流速读数: String(numericValue(flow['流速读数'])),
    过流面积: '',
    流量: '',
    [LEDGER_BASIS_FIELD]: LEDGER_BASIS.provisional,
    负责人: String(flow['负责人'] ?? ''),
    附注: `由流量测定#${flow.id}领取临时依据（仅有效流速，过流面积待补）`,
  })
}

/** 月度统计选择「保留待补资料，直到能确认整笔流量」。 */
export function holdFlowBasisAsPending(registration: string): EntryRow | null {
  const flow = findFlowByRegistration(registration)
  if (!flow) return null
  return upsertMonthlyLedger({
    断面编号: String(flow['断面编号'] ?? ''),
    登记编号: registration,
    流速读数: hasVelocity(flow) ? String(numericValue(flow['流速读数'])) : '',
    过流面积: hasFlowArea(flow) ? String(numericValue(flow['过流面积'])) : '',
    流量: '',
    [LEDGER_BASIS_FIELD]: LEDGER_BASIS.pending,
    负责人: String(flow['负责人'] ?? ''),
    附注: `由流量测定#${flow.id}保留待补资料（面积补录确认后再计入正式）`,
  })
}

export function findFlowByRegistration(registration: string): EntryRow | null {
  return listRows('flow').find((row) =>
    String(row['登记编号'] ?? '').trim() === registration.trim(),
  ) ?? null
}

/** 补录/送审：按登记编号 upsert 流量记录，兼容已有编号，重复提交不产生副本。 */
export function saveFlowMeasurement(
  values: Record<string, string>,
  options: { submit?: boolean } = {},
): EntryRow | null {
  const registration = String(values['登记编号'] ?? '').trim() || String(values['断面编号'] ?? '').trim()
  if (!registration) return null
  const rows = listRows('flow')
  const index = rows.findIndex((row) => String(row['登记编号'] ?? '').trim() === registration)
  const existing = index >= 0 ? rows[index] : null
  const clean = Object.fromEntries(
    Object.entries(values)
      .map(([field, value]) => [field, String(value ?? '').trim()])
      .filter(([, value]) => value !== ''),
  ) as Record<string, string>
  if (existing) {
    // 先取最新落盘记录，兼容另一页已用同一登记编号补录的情况。
    const latest = listRows('flow')
    const current = latest.find((row) => String(row['登记编号'] ?? '').trim() === registration)
    if (!current) return null
    // 面积/流速已有有效值时保留先落盘的值，两页并发补录只生效一次。
    const merged: EntryRow = { ...current }
    for (const [field, value] of Object.entries(clean)) {
      if (['流速读数', '过流面积'].includes(field) && String(merged[field] ?? '').trim()) continue
      merged[field] = value
    }
    const submit = options.submit && current.status !== '已确认'
    const updated: EntryRow = {
      ...merged,
      id: current.id,
      status: submit ? '待确认' : current.status,
      pending: submit ? true : current.pending,
    }
    const at = latest.findIndex((row) => Number(row.id) === Number(current.id))
    saveRows('flow', [...latest.slice(0, at), updated, ...latest.slice(at + 1)])
    return updated
  }
  const missing = validate(clean)
  if (missing.length) return null
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const created: EntryRow = {
    id,
    status: options.submit ? '待确认' : STATUS_ORDER[0],
    pending: true,
    abnormal: false,
    断面编号: clean['断面编号'] ?? '',
    流速读数: clean['流速读数'] ?? '',
    过流面积: clean['过流面积'] ?? '',
    登记编号: registration,
    负责人: clean['负责人'] ?? '',
    生效版本: clean['生效版本'] ?? `v1.${id}`,
    附注: clean['附注'] ?? '',
  }
  saveRows('flow', [...rows, created])
  return created
}

/** 动作后的台账同步钩子（local-service 在落盘后调用）。 */
export function afterAction(action: string, row: EntryRow): string | null {
  if (action === OPERATION_TERM && row.status === '已确认') {
    const entry = recordFlowConfirmationInMonthlyLedger(row)
    if (entry) {
      const basis = String(entry[LEDGER_BASIS_FIELD] ?? '')
      return `已回写月报台账（${basis}依据）`
    }
  }
  return null
}