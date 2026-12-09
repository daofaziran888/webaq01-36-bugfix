/**
 * 流量测定缺项判定 / 月报台账回写 / 临时依据领取 的验收测试。
 * 覆盖：完整测定、面积缺失后的当次月报、实际补录后送审，以及补录后的并发提交。
 */
import { beforeEach, describe, expect, it } from 'vitest'

import { listRows, resetRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  MONTHLY_LEDGER_MODULE,
  OPERATION_TERM as FLOW_CONFIRM,
  calculateFlowRate,
  flowContributionToMonthly,
  measurementState,
  recordFlowConfirmationInMonthlyLedger,
  saveFlowMeasurement,
  sectionMonitoringSnapshot,
  validateForConfirmation,
} from '@/domain/flow'
import {
  acceptTemporaryFlowBasis,
  basinMonthlySummary,
  flowBasisSummary,
  listFlowBasis,
  monthlyBasisCheck,
  retainPendingFlowBasis,
  unresolvedFlowBasis,
} from '@/domain/monthly'
import { createEntry, moduleMeta, runAction } from '@/api/local-service'
import { domainFor } from '@/domain'

function flowRow(overrides: Partial<EntryRow> = {}): EntryRow {
  return {
    id: 900,
    status: '草稿',
    pending: true,
    abnormal: false,
    断面编号: 'FLOW-M76',
    流速读数: '2.5',
    过流面积: '',
    登记编号: 'FLOW-M76',
    负责人: '测定员',
    生效版本: 'v1',
    附注: '',
    ...overrides,
  }
}

function resetAll() {
  for (const key of ['flow', MONTHLY_LEDGER_MODULE, 'monthly']) {
    resetRows(key)
  }
  saveRows('flow', [flowRow()])
}

describe('断面测量判定条件', () => {
  beforeEach(resetAll)

  it('缺过流面积时点「测定流量」被拒绝，不错误显示已确认', () => {
    const result = runAction('flow', 900, FLOW_CONFIRM)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('过流面积')
    expect(validateForConfirmation(listRows('flow')[0]).length).toBeGreaterThan(0)
    expect(listRows('flow')[0].status).toBe('草稿')
  })

  it('流速、面积完整时照常确认并回写月报台账', () => {
    saveRows('flow', [flowRow({ 过流面积: '10', status: '草稿' })])
    const result = runAction('flow', 900, FLOW_CONFIRM)
    expect(result.ok).toBe(true)
    expect(result.message).toContain('已确认')
    const confirmed = listRows('flow')[0]
    expect(confirmed.status).toBe('已确认')
    expect(calculateFlowRate(confirmed)).toBe(25)

    const ledger = listRows(MONTHLY_LEDGER_MODULE).find((row) => row['登记编号'] === 'FLOW-M76')
    expect(ledger).toBeDefined()
    expect(ledger?.['统计依据']).toBe('正式')
    expect(ledger?.['流量']).toBe('25')
  })

  it('缺项不会被当成有效的零值', () => {
    const incomplete = flowRow({ 流速读数: '2.5', 过流面积: '' })
    expect(calculateFlowRate(incomplete)).toBeNull()
    expect(calculateFlowRate(flowRow({ 流速读数: '', 过流面积: '10' }))).toBeNull()
    expect(calculateFlowRate(flowRow({ 流速读数: '0', 过流面积: '0' }))).toBe(0)
    expect(measurementState(incomplete)).toBe('仅有流速')
    expect(sectionMonitoringSnapshot('FLOW-M76').avgFlowRate).toBeNull()
    expect(flowContributionToMonthly('FLOW-M76').flowRate).toBeNull()
  })

  it('非数值同样不能确认', () => {
    expect(validateForConfirmation(flowRow({ 过流面积: 'abc' }))) .toEqual(['过流面积'])
    expect(validateForConfirmation(flowRow({ 流速读数: 'abc', 过流面积: '10' }))).toEqual(['流速读数'])
    const result = runAction('flow', 900, FLOW_CONFIRM)
    expect(result.ok).toBe(false)
  })
})

describe('面积缺失后的当次月报', () => {
  beforeEach(resetAll)

  it('打开月报时能领取只含有效流速的临时依据', () => {
    const check = monthlyBasisCheck()
    expect(check.claimable).toContain('FLOW-M76')
    expect(check.unresolved).toContain('FLOW-M76')

    const entry = acceptTemporaryFlowBasis('FLOW-M76')
    expect(entry).not.toBeNull()
    expect(entry?.['统计依据']).toBe('临时')
    expect(entry?.['流速读数']).toBe('2.5')
    expect(entry?.['过流面积']).toBe('')
    expect(entry?.['流量']).toBe('')

    const summary = flowBasisSummary()
    expect(summary.provisionalCount).toBe(1)
    expect(summary.formalFlowTotal).toBeNull()
    expect(summary.velocityOnlyCount).toBe(1)
    expect(unresolvedFlowBasis()).toEqual([])
  })

  it('也可以保留一项待补资料', () => {
    const entry = retainPendingFlowBasis('FLOW-M76')
    expect(entry?.['统计依据']).toBe('待补')
    expect(flowBasisSummary().pendingCount).toBe(1)
    expect(unresolvedFlowBasis()).toEqual([])
  })

  it('依据未核实时月报不能生成', () => {
    const result = runAction('monthly', 1, '提交月报')
    expect(result.ok).toBe(false)
    expect(result.message).toContain('FLOW-M76')
  })

  it('流量清单与月报页面都保留实际流速依据', () => {
    const basis = listFlowBasis().find((row) => row.registration === 'FLOW-M76')
    expect(basis?.velocity).toBe('2.5')
    expect(basis?.area).toBe('')
    expect(basis?.flowRate).toBeNull()
    expect(basis?.state).toBe('仅有流速')
    expect(basis?.claimableProvisional).toBe(true)
  })

  it('已确认的完整测定仍可查询', () => {
    saveRows('flow', [flowRow({ 过流面积: '4', status: '已确认' })])
    recordFlowConfirmationInMonthlyLedger(listRows('flow')[0])
    const basis = listFlowBasis().find((row) => row.registration === 'FLOW-M76')
    expect(basis?.basis).toBe('正式')
    expect(basis?.confirmed).toBe(true)
    expect(basis?.flowRate).toBe(10)
    expect(monthlyBasisCheck().formal).toContain('FLOW-M76')
  })
})

describe('补录面积后并发送审只生效一次', () => {
  beforeEach(resetAll)

  it('同一登记号并发送审只保留一条记录', () => {
    const first = saveFlowMeasurement(
      { 断面编号: 'FLOW-M76', 流速读数: '2.5', 过流面积: '8', 登记编号: 'FLOW-M76', 负责人: '测定员' },
      { submit: true },
    )
    const second = saveFlowMeasurement(
      { 断面编号: 'FLOW-M76', 流速读数: '2.5', 过流面积: '8', 登记编号: 'FLOW-M76', 负责人: '测定员' },
      { submit: true },
    )
    expect(first?.id).toBe(900)
    expect(second?.id).toBe(900)
    const rows = listRows('flow').filter((row) => row['登记编号'] === 'FLOW-M76')
    expect(rows).toHaveLength(1)
    // 补录/送审阶段只保留一条流量记录；台账在确认后才回写。
    expect(listRows(MONTHLY_LEDGER_MODULE).filter((row) => row['登记编号'] === 'FLOW-M76')).toHaveLength(0)
  })

  it('补录面积并确认后，临时依据升级为正式统计', () => {
    acceptTemporaryFlowBasis('FLOW-M76')
    saveFlowMeasurement(
      { 断面编号: 'FLOW-M76', 流速读数: '2.5', 过流面积: '8', 登记编号: 'FLOW-M76', 负责人: '测定员' },
      { submit: true },
    )
    const result = runAction('flow', 900, FLOW_CONFIRM)
    expect(result.ok).toBe(true)
    const entry = listRows(MONTHLY_LEDGER_MODULE).find((row) => row['登记编号'] === 'FLOW-M76')
    expect(entry?.['统计依据']).toBe('正式')
    expect(entry?.['流量']).toBe('20')
    expect(flowBasisSummary().formalFlowTotal).toBe(20)
    expect(flowBasisSummary().pendingCount).toBe(0)
  })

  it('正式记录不会被再次提交覆盖成临时依据', () => {
    saveRows('flow', [flowRow({ 过流面积: '4', status: '已确认' })])
    recordFlowConfirmationInMonthlyLedger(listRows('flow')[0])
    const before = listRows(MONTHLY_LEDGER_MODULE)
    saveFlowMeasurement(
      { 断面编号: 'FLOW-M76', 流速读数: '2.5', 过流面积: '', 登记编号: 'FLOW-M76' },
      { submit: true },
    )
    expect(listRows(MONTHLY_LEDGER_MODULE)).toHaveLength(before.length)
    expect(listRows(MONTHLY_LEDGER_MODULE)[0]['统计依据']).toBe('正式')
  })
})

describe('模块元数据接入判定', () => {
  it('flow/monthly 元数据带动作前置校验', () => {
    expect(domainFor('flow').validate({ 断面编号: 'X', 流速读数: '1', 过流面积: '' })).toEqual([])
    expect(domainFor('flow').actionTarget(FLOW_CONFIRM)).toBe('已确认')
    expect(moduleMeta('flow').guard).toBeTypeOf('function')
    expect(moduleMeta('monthly').guard).toBeTypeOf('function')
  })

  it('登记入口允许先记流速，缺面积的记录也能保存', () => {
    const result = createEntry('flow', { 断面编号: 'FLOW-M77', 流速读数: '1.8', 过流面积: '', 登记编号: 'FLOW-M77' })
    expect(result.ok).toBe(true)
    const saved = listRows('flow').find((row) => row['登记编号'] === 'FLOW-M77')
    expect(saved?.['流速读数']).toBe('1.8')
    expect(saved?.status).toBe('草稿')
  })

  it('同一登记编号重复登记只补录、不新增副本', () => {
    saveRows('flow', [flowRow()])
    createEntry('flow', { 断面编号: 'FLOW-M76', 流速读数: '2.5', 过流面积: '6', 登记编号: 'FLOW-M76' })
    createEntry('flow', { 断面编号: 'FLOW-M76', 流速读数: '2.5', 过流面积: '6', 登记编号: 'FLOW-M76' })
    expect(listRows('flow').filter((row) => row['登记编号'] === 'FLOW-M76')).toHaveLength(1)
  })

  it('月报汇总携带同一份流量口径', () => {
    expect(basinMonthlySummary('监测站点样例', '2026-12').flowBasis).toHaveProperty('formalFlowTotal')
  })
})
