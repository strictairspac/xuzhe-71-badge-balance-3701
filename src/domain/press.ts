import type { MoldOrder, Paper, PaperStatus, Press, Tone } from '../core/types'

export const paperStatusLabel: Record<PaperStatus, string> = {
  printing: '出纸待确认',
  ready: '待验纸',
  verified: '已验纸',
  used: '已开模',
  void: '已作废',
}

export const paperStatusTone: Record<PaperStatus, Tone> = {
  printing: 'warn',
  ready: 'neutral',
  verified: 'good',
  used: 'good',
  void: 'neutral',
}

const minutes = (offset: number, from: number) => new Date(from + offset * 60000).toISOString()

// 交接班前的初始安排：唯一可立即印好的空纸印给确定缺纸的乙单交班；
// 先到的甲单定位纸出纸时断电、回执未到，标记可开模，待原纸确认后验纸开模。
export function seedPress(from = Date.now()): Press {
  return {
    blanks: 0,
    orders: [
      {
        id: 'JIA', title: '甲单', arrivedAt: minutes(-15, from), handoffAt: minutes(5, from), countAt: minutes(10, from),
        pin: { x: 30, y: 10 }, revision: 1, moldable: true,
        note: '先到，保留开模机会。定位纸出纸时断电、回执未到，待清点确认原纸后验纸开模；清点不到再补印。',
      },
      {
        id: 'YI', title: '乙单', arrivedAt: minutes(-8, from), handoffAt: minutes(5, from),
        pin: { x: 36, y: 8 }, revision: 1, moldable: false,
        note: '确定缺纸，已用唯一可立即印好的空纸加印，凭纸赶上交班；本班不排开模。',
      },
    ],
    papers: [
      { id: '甲-1', orderId: 'JIA', revision: 1, status: 'printing', printedAt: minutes(-12, from), note: '出纸时断电，回执未到，约十分钟后清点。' },
      { id: '乙-1', orderId: 'YI', revision: 1, status: 'ready', printedAt: minutes(-2, from), note: '交班前加印，回执已确认。' },
    ],
  }
}

const statuses: PaperStatus[] = ['printing', 'ready', 'verified', 'used', 'void']
const validPin = (pin: unknown): pin is { x: number; y: number } =>
  !!pin && typeof pin === 'object' &&
  Number.isFinite((pin as { x: number }).x) && Number.isFinite((pin as { y: number }).y)

export function normalizePress(data: unknown): Press | undefined {
  if (!data || typeof data !== 'object') return
  const { orders, papers, blanks } = data as Press
  if (!Array.isArray(orders) || !Array.isArray(papers) || !Number.isFinite(blanks) || blanks < 0) return
  const orderIds = new Set<string>()
  for (const order of orders as MoldOrder[]) {
    if (!order || typeof order.id !== 'string' || typeof order.title !== 'string') return
    if (typeof order.arrivedAt !== 'string' || typeof order.handoffAt !== 'string') return
    if (!validPin(order.pin) || !Number.isFinite(order.revision) || typeof order.moldable !== 'boolean') return
    if (order.mold && (typeof order.mold.paperId !== 'string' || !validPin(order.mold.pin))) return
    orderIds.add(order.id)
  }
  for (const paper of papers as Paper[]) {
    if (!paper || typeof paper.id !== 'string' || !orderIds.has(paper.orderId)) return
    if (!statuses.includes(paper.status) || !Number.isFinite(paper.revision)) return
  }
  return { orders, papers, blanks }
}
