import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { seedPress } from '../domain/press'
import { readState, writeState } from './storage'
import { evaluate } from '../domain/analysis'
import { validateFields } from './validation'
import type { Item, MoldOrder, Paper, Parameters, Press, Role, Snapshot, State } from './types'

export function createWorkspace() {
  let current: State = readState() ?? { items: structuredClone(seedRecords), runs: [], handoffs: [], role: 'operator', press: seedPress() }
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run: Snapshot = {
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          scenario,
          parameters: { ...parameters },
          inputs: items.map(item => item.name + ' · ' + item.id),
          result: evaluate(items, parameters),
        }
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      if (!current.runs.some(run => run.id === runId)) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },
    printPaper(orderId: string) {
      if (current.role !== 'operator') return '请切换到录入员后出纸。'
      const press = current.press
      const order = press.orders.find(row => row.id === orderId)
      if (!order) return '这份交接单不存在。'
      if (press.blanks <= 0) return '空纸已用完，请先入库空纸。'
      const reprint = press.papers.some(paper => paper.orderId === orderId)
      const serial = press.papers.filter(paper => paper.orderId === orderId).length + 1
      const paper: Paper = {
        id: order.title.slice(0, 1) + '-' + serial,
        orderId,
        revision: order.revision,
        status: 'printing',
        printedAt: new Date().toISOString(),
        note: reprint ? '补印换发新纸号，原纸记录保留。' : '出纸登记，等待回执。',
      }
      return commit({ ...current, press: { ...press, blanks: press.blanks - 1, papers: [paper, ...press.papers] } })
    },
    receivePrint(paperId: string) {
      if (current.role !== 'operator') return '请切换到录入员后登记回执。'
      const press = current.press
      const paper = press.papers.find(row => row.id === paperId)
      if (!paper) return '回执纸号不存在，未入账。'
      if (paper.status === 'void') return '此纸已作废，晚到的回执仅登记原纸，不恢复。'
      if (paper.status !== 'printing') return ''
      const papers = press.papers.map(row => row.id === paperId ? { ...row, status: 'ready' as const } : row)
      return commit({ ...current, press: { ...press, papers } })
    },
    verifyPaper(paperId: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后验纸。'
      const press = current.press
      const paper = press.papers.find(row => row.id === paperId)
      if (!paper) return '这张纸不存在。'
      const order = press.orders.find(row => row.id === paper.orderId)
      if (!order) return '这份交接单不存在。'
      if (paper.status === 'verified') return ''
      if (paper.status === 'printing') return '此纸回执未到，不能验纸。'
      if (paper.status === 'void') return '此纸已作废，不能验纸。'
      if (paper.status === 'used') return '此纸已开模。'
      if (paper.revision !== order.revision) return '纸面针位已改版，此纸不可验。'
      const papers = press.papers.map(row => row.id === paperId ? { ...row, status: 'verified' as const } : row)
      return commit({ ...current, press: { ...press, papers } })
    },
    claimMold(paperId: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后开模。'
      const press = current.press
      const paper = press.papers.find(row => row.id === paperId)
      if (!paper) return '这张纸不存在。'
      const order = press.orders.find(row => row.id === paper.orderId)
      if (!order) return '这份交接单不存在。'
      if (!order.moldable) return '此单未排开模，定位纸仅作交班。'
      if (order.mold) {
        if (order.mold.paperId === paper.id) return ''
        return '此单已用纸 ' + order.mold.paperId + ' 开模，同一单最多用一张纸。'
      }
      if (paper.status === 'void') return '此纸已作废，不能开模。'
      if (paper.status !== 'verified') return '开模前请先验纸。'
      if (paper.revision !== order.revision) return '纸面针位与当前版本不符，请重新出纸。'
      const mold = { paperId: paper.id, at: new Date().toISOString(), pin: { ...order.pin }, revision: order.revision }
      const papers = press.papers.map(row => row.id === paperId ? { ...row, status: 'used' as const } : row)
      const orders = press.orders.map(row => row.id === paper.orderId ? { ...row, mold } : row)
      return commit({ ...current, press: { ...press, papers, orders } })
    },
    revisePin(orderId: string, x: number, y: number) {
      if (current.role !== 'reviewer') return '请切换到复核员后改版。'
      const press = current.press
      const order = press.orders.find(row => row.id === orderId)
      if (!order) return '这份交接单不存在。'
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 180 || y < 0 || y > 180) return '请填写 0–180 mm 内的有效针位。'
      if (x === order.pin.x && y === order.pin.y) return '针位未变化，无需改版。'
      const revision = order.revision + 1
      const orders: MoldOrder[] = press.orders.map(row => row.id === orderId ? { ...row, pin: { x, y }, revision } : row)
      const papers = press.papers.map(row =>
        row.orderId === orderId && ['printing', 'ready', 'verified'].includes(row.status)
          ? { ...row, status: 'void' as const, note: row.note + '（针位改版，旧纸失效）' }
          : row)
      return commit({ ...current, press: { ...press, orders, papers } })
    },
    restock() {
      if (current.role !== 'operator') return '请切换到录入员后入库空纸。'
      const press: Press = { ...current.press, blanks: current.press.blanks + 1 }
      return commit({ ...current, press })
    },
  }
}

export const workspace = createWorkspace()
