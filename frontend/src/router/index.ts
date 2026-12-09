import { computed, ref } from 'vue'
import type { Component } from 'vue'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'

// 轻量页面路由：只区分「运营概览」与「业务模块」，用 History API 切换，
// 不打包整套 vue-router，冷开页面时首屏脚本更小。
function currentPathname(): string {
  if (typeof window === 'undefined') return '/'
  return window.location.pathname
}

export const routePath = ref(currentPathname())

export const currentModuleKey = computed(() =>
  routePath.value.replace(/^\/+/, '').split('/')[0]?.split('?')[0] ?? '',
)

export const currentView = computed<Component>(() =>
  currentModuleKey.value ? WorkbenchView : Overview,
)

export function navigate(path: string): void {
  if (typeof window !== 'undefined') {
    window.history.pushState({}, '', path)
  }
  routePath.value = path
}

export function startRouter(): void {
  if (typeof window === 'undefined') return
  window.addEventListener('popstate', () => {
    routePath.value = currentPathname()
  })
}
