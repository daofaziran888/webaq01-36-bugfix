import type { EntryRow } from "./types"

// 示例数据：首次打开时播种，之后浏览器里的改动优先，重置才会回到这份。
// 每个模块只登记字段表和生成模板，避免把同样的样例文本重复多遍。
// 模板：C=编号（前缀-序号），S=样例（名称样例N），D=日期（2026-09-0N），L=固定值。
const STATUSES = ["草稿", "待确认", "已确认", "已撤回"]

type Template = { k: string; s: string; c: string; f: string[]; t: string; v: Record<string, string[]> }
type SeedRow = [number, number, number, number, ...string[]]

const MODULES: Template[] = [
  {
    k: "station", s: "监测站点", c: "STAT",
    f: ["站点编号", "所属流域", "监测类型", "登记编号", "负责人", "生效版本", "附注"],
    t: "CSSCSSS",
    v: {},
  },
  {
    k: "water", s: "水质记录", c: "WATE",
    f: ["采样点位", "溶解氧值", "浊度读数", "登记编号", "负责人", "生效版本", "附注"],
    t: "SSSCSSS",
    v: {},
  },
  {
    k: "noise", s: "噪声监测", c: "NOIS",
    f: ["监测点位", "分贝读数", "监测时段", "登记编号", "负责人", "生效版本", "附注"],
    t: "SSDCSSS",
    v: {},
  },
  {
    k: "air", s: "气体分析", c: "AIR",
    f: ["监测点位", "二氧化硫", "氮氧化物", "登记编号", "负责人", "生效版本", "附注"],
    t: "SSSCSSS",
    v: {},
  },
  {
    k: "soil", s: "土壤检测", c: "SOIL",
    f: ["采样编号", "有机质", "重金属", "登记编号", "负责人", "生效版本", "附注"],
    t: "CSSCSSS",
    v: {},
  },
  {
    k: "patrol", s: "巡查路径", c: "PATR",
    f: ["起点编号", "终点编号", "路径长度", "登记编号", "负责人", "生效版本", "附注"],
    t: "CCSCSSS",
    v: {},
  },
  {
    k: "device", s: "监测设备", c: "DEVI",
    f: ["设备编号", "校准日期", "下次维护", "登记编号", "负责人", "生效版本", "附注"],
    t: "CDSCSSS",
    v: {},
  },
  {
    k: "lab", s: "分析报告", c: "LAB",
    f: ["样本编号", "检测指标", "分析方法", "登记编号", "负责人", "生效版本", "附注"],
    t: "CSSCSSS",
    v: {},
  },
  {
    k: "photo", s: "现场照片", c: "PHOT",
    f: ["拍摄对象", "拍摄时段", "照片序号", "登记编号", "负责人", "生效版本", "附注"],
    t: "SDSCSSS",
    v: {},
  },
  {
    k: "flow", s: "流量测定", c: "FLOW",
    f: ["断面编号", "流速读数", "过流面积", "登记编号", "负责人", "生效版本", "附注"],
    t: "CSSCSSS",
    v: {},
  },
  {
    k: "plankton", s: "浮游生物", c: "PLAN",
    f: ["采样编号", "优势种群", "密度计数", "登记编号", "负责人", "生效版本", "附注"],
    t: "CSSCSSS",
    v: {},
  },
  {
    k: "sediment", s: "底泥记录", c: "SEDI",
    f: ["断面编号", "泥层厚度", "有机质值", "登记编号", "负责人", "生效版本", "附注"],
    t: "CSSCSSS",
    v: {},
  },
  {
    k: "alert", s: "超标报警", c: "ALER",
    f: ["监测项目", "超标倍数", "通知对象", "登记编号", "负责人", "生效版本", "附注"],
    t: "SSSCSSS",
    v: {},
  },
  {
    k: "transfer", s: "样品流转", c: "TRAN",
    f: ["样品编号", "接收单位", "送样日期", "登记编号", "负责人", "生效版本", "附注"],
    t: "LSDCSSS",
    v: {"样品编号": ["SAMPLE-0001", "SAMPLE-0002", "SAMPLE-0003"]},
  },
  {
    k: "calibration", s: "标样核查", c: "CALI",
    f: ["标样编号", "标样浓度", "核查结果", "登记编号", "负责人", "生效版本", "附注"],
    t: "CSSCSSS",
    v: {},
  },
  {
    k: "monthly", s: "监测月报", c: "MONT",
    f: ["统计月份", "流域名称", "达标率", "登记编号", "负责人", "生效版本", "附注"],
    t: "SSSCSSS",
    v: {},
  },
  {
    k: "handover", s: "班次交班", c: "HAND",
    f: ["交班人员", "接班人员", "待办事项", "登记编号", "负责人", "生效版本", "附注"],
    t: "SSSCSSS",
    v: {},
  },
  {
    k: "audit", s: "数据审核", c: "AUDI",
    f: ["审核编号", "审核结论", "审核日期", "登记编号", "负责人", "生效版本", "附注"],
    t: "CSDCSSS",
    v: {},
  },
]

function valueFor(module: Template, kind: string, field: string, index: number): string {
  const n = index + 1
  if (kind === "C") return `${module.c}-${String(n).padStart(4, "0")}`
  if (kind === "S") return `${module.s}样例${n}`
  if (kind === "D") return `2026-09-0${n}`
  return module.v[field]?.[index] ?? ""
}

function seedRows(module: Template): SeedRow[] {
  // 播种固定三行，状态依次为 草稿 / 待确认 / 已确认，与示例数据一致。
  return [0, 1, 2].map((index) => {
    const row: SeedRow = [index + 1, index, index === 2 ? 0 : 1, index === 1 ? 1 : 0]
    module.f.forEach((field, position) => {
      row.push(valueFor(module, module.t[position] ?? "L", field, index))
    })
    return row
  })
}

function expand(module: Template): EntryRow[] {
  return seedRows(module).map(([id, status, pending, abnormal, ...values]) => {
    const row: EntryRow = { id, status: STATUSES[status], pending: pending === 1, abnormal: abnormal === 1 }
    module.f.forEach((field, position) => { row[field] = values[position] ?? "" })
    return row
  })
}

export const SEED_ROWS: Record<string, EntryRow[]> = Object.fromEntries(
  MODULES.map((module) => [module.k, expand(module)]),
)