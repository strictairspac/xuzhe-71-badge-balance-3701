<script setup lang="ts">
import { computed, ref } from 'vue'
import { paperStatusLabel, paperStatusTone } from '../domain/press'
import { rowTime } from '../core/workspace'
import { useWorkspace, workspace } from '../store'
import type { Metric } from '../core/types'
import MetricsStrip from './MetricsStrip.vue'

const app = useWorkspace()
const press = computed(() => app.state.press)
const error = ref('')
const drafts = ref<Record<string, { x: string; y: string }>>(
  Object.fromEntries(app.state.press.orders.map(order => [order.id, { x: String(order.pin.x), y: String(order.pin.y) }])),
)
const summary = computed<Metric[]>(() => [
  { label: '空纸余量', value: press.value.blanks + ' 张', detail: '出纸与补印各消耗一张' },
  { label: '可开模', value: press.value.orders.filter(order => order.moldable).map(order => order.title).join('、') || '—', detail: '先到的甲单保留开模机会' },
  { label: '交班时间', value: press.value.orders.length ? rowTime(press.value.orders[0].handoffAt) : '—', detail: '两单同一班次交班' },
  { label: '已开模', value: press.value.orders.filter(order => order.mold).length + ' 单', detail: '已开的模留存原针位' },
])
function papersOf(orderId: string) {
  return press.value.papers.filter(paper => paper.orderId === orderId)
}
function print(orderId: string) { error.value = workspace.printPaper(orderId) }
function receive(paperId: string) { error.value = workspace.receivePrint(paperId) }
function verify(paperId: string) { error.value = workspace.verifyPaper(paperId) }
function claim(paperId: string) { error.value = workspace.claimMold(paperId) }
function restock() { error.value = workspace.restock() }
function revise(orderId: string) {
  const draft = drafts.value[orderId]
  if (!draft.x.trim() || !draft.y.trim()) {
    error.value = '请填写新针位坐标。'
    return
  }
  error.value = workspace.revisePin(orderId, Number(draft.x), Number(draft.y))
}
</script>

<template>
  <section class="panel press-board" aria-label="定位纸与开模">
    <div class="actions">
      <h2>定位纸与开模</h2>
      <StatusPill :tone="press.blanks > 0 ? 'neutral' : 'warn'">空纸 {{ press.blanks }} 张</StatusPill>
      <AppButton :disabled="app.state.role !== 'operator'" @click="restock">空纸入库</AppButton>
    </div>
    <p>交接安排：唯一可立即印好的空纸已印给确定缺纸的乙单，凭纸赶上交班；先到的甲单标记可开模，其定位纸出纸时断电、回执未到，待清点确认原纸后验纸开模，清点不到再补印换号。</p>
    <MetricsStrip :metrics="summary" />
    <div class="press-orders">
      <article v-for="order in press.orders" :key="order.id" class="press-order">
        <header class="order-head">
          <h3>{{ order.title }}</h3>
          <StatusPill :tone="order.moldable ? 'good' : 'neutral'">{{ order.moldable ? '可开模' : '仅交班' }}</StatusPill>
        </header>
        <p class="order-meta">
          当前针位 v{{ order.revision }}（{{ order.pin.x }}, {{ order.pin.y }}）mm · 到达 {{ rowTime(order.arrivedAt) }} · 交班 {{ rowTime(order.handoffAt) }}<template v-if="order.countAt"> · 清点 {{ rowTime(order.countAt) }}</template>
        </p>
        <p class="muted">{{ order.note }}</p>
        <ul class="paper-list">
          <li v-for="paper in papersOf(order.id)" :key="paper.id" class="paper-row">
            <div class="paper-info">
              <strong>纸号 {{ paper.id }}</strong>
              <StatusPill :tone="paperStatusTone[paper.status]">{{ paperStatusLabel[paper.status] }}</StatusPill>
              <small>v{{ paper.revision }} · {{ rowTime(paper.printedAt) }} 出纸</small>
              <small class="muted">{{ paper.note }}</small>
            </div>
            <div class="actions paper-actions">
              <AppButton v-if="paper.status === 'printing'" :disabled="app.state.role !== 'operator'" @click="receive(paper.id)">回执登记</AppButton>
              <AppButton v-if="paper.status === 'ready'" :disabled="app.state.role !== 'reviewer'" @click="verify(paper.id)">验纸</AppButton>
              <AppButton v-if="paper.status === 'verified' || order.mold?.paperId === paper.id" :disabled="app.state.role !== 'reviewer'" @click="claim(paper.id)">领用开模</AppButton>
            </div>
          </li>
        </ul>
        <p v-if="order.mold" class="mold-record">
          已开模 · 纸号 {{ order.mold.paperId }} · {{ rowTime(order.mold.at) }}<br />
          <small>留存原针位 v{{ order.mold.revision }}（{{ order.mold.pin.x }}, {{ order.mold.pin.y }}）mm，此后改版不影响此模。</small>
        </p>
        <div class="actions">
          <AppButton :disabled="app.state.role !== 'operator' || press.blanks <= 0" @click="print(order.id)">{{ papersOf(order.id).length ? '补印（换纸号）' : '出纸' }}</AppButton>
        </div>
        <form class="revise-form" novalidate @submit.prevent="revise(order.id)">
          <label class="field"><span>新针位横坐标 <small>mm</small></span><input v-model="drafts[order.id].x" type="number" min="0" max="180" step="0.5" :disabled="app.state.role !== 'reviewer'" /></label>
          <label class="field"><span>新针位纵坐标 <small>mm</small></span><input v-model="drafts[order.id].y" type="number" min="0" max="180" step="0.5" :disabled="app.state.role !== 'reviewer'" /></label>
          <AppButton type="submit" :disabled="app.state.role !== 'reviewer'">针位改版</AppButton>
        </form>
      </article>
    </div>
    <p v-if="error" class="feedback" role="alert">{{ error }}</p>
    <p class="muted press-hint">出纸、回执登记与空纸入库由录入员操作；验纸、领用开模与针位改版由复核员操作。同一单两张纸最多用一张，晚到的出纸回执认原纸，针位改版后旧纸失效。</p>
  </section>
</template>
