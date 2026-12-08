<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute, useRouter, RouterView } from 'vue-router'
import { useRegisterSW } from 'virtual:pwa-register/vue'
import { pb } from '@/lib/pocketbase'
import { useToast } from '@/composables/useToast'
import { useMobileEnv } from '@/composables/useMobileEnv'
import { useWalletNav } from '@/composables/useWalletNav'
import { useWalletAction } from '@/composables/useWalletAction'
import { postDueRecurringTransactions } from '@/composables/useRecurringAutoPost'
import {
  ACTION_ROUTE_MAP,
  NAVIGATION_ONLY_ACTIONS,
} from '@/lib/wallet/navigation'
import WalletNavList from './WalletNavList.vue'
import WallecxSkeleton from '@/components/wallecx/WallecxSkeleton.vue'
import PwaInstallBanner from '@/components/wallecx/PwaInstallBanner.vue'
import '@/assets/wallecx-overrides.css'

const route = useRoute()
const router = useRouter()
const toast = useToast()
const { isStandalone } = useMobileEnv()
const { isSidebarOpen, closeSidebar, isSidebarCollapsed, toggleSidebarCollapsed } =
  useWalletNav()
const { pendingAction, setPendingAction, clearPendingAction } = useWalletAction()

function isIosSafari(): boolean {
  const ua = navigator.userAgent
  return /iPad|iPhone|iPod/.test(ua) && !/CriOS|FxiOS|OPiOS|mercury/i.test(ua)
}

// --- PWA-06: SW update prompt ---
// needRefresh becomes true when a new SW has installed and is waiting to activate.
// registerType: 'prompt' (vite.config.ts) guarantees this never auto-reloads.
const { needRefresh, updateServiceWorker } = useRegisterSW()

watch(needRefresh, (val) => {
  if (!val) return
  toast.info('A new version of Kaheeta is available.', {
    duration: Infinity,
    style: { paddingBottom: 'env(safe-area-inset-bottom)' },
    action: {
      label: 'Refresh',
      onClick: () => updateServiceWorker(true),
    },
    cancel: {
      label: 'Later',
      onClick: () => {
        needRefresh.value = false
      },
    },
  })
})

// --- Deep-link actions (?action=…) ---
// Decode the query into the shared pending-action ref, then move to the section
// that owns the handler. `router.replace` keeps the action out of history while
// preserving any other query params.
function actionFreeQuery() {
  const query = { ...route.query }
  delete query.action
  return query
}

function clearActionQuery(): void {
  void router.replace({ query: actionFreeQuery() })
}

watch(
  () => route.query.action,
  (raw) => {
    if (raw === undefined || raw === null || raw === '') return

    // A repeated `?action=a&action=b` is invalid — drop it rather than guess.
    if (typeof raw !== 'string') {
      clearActionQuery()
      return
    }

    const target = ACTION_ROUTE_MAP[raw]
    if (!target) {
      clearActionQuery()
      return
    }

    const alreadyThere = route.name === target
    if (!NAVIGATION_ONLY_ACTIONS.has(raw)) {
      setPendingAction(raw)
    }

    if (alreadyThere) {
      clearActionQuery()
    } else {
      void router.replace({ name: target, query: actionFreeQuery() })
    }
  },
  { immediate: true },
)

// A route change dismisses the mobile drawer. It also drops a pending action if
// we landed anywhere except its owner: that means the handoff navigation was
// superseded (fast user navigation, failed chunk, logout), and leaving the
// singleton set would replay the dialog on a much later visit.
watch(
  () => route.fullPath,
  () => {
    closeSidebar()
    const pending = pendingAction.value
    if (pending && route.name !== ACTION_ROUTE_MAP[pending]) {
      clearPendingAction()
    }
  },
)

onBeforeUnmount(() => {
  clearPendingAction()
})

// Restore focus to the trigger after close. PrimeVue's Drawer does not return
// focus to the opener, so do it ourselves once the close render has flushed.
let previouslyFocused: HTMLElement | null = null
watch(isSidebarOpen, (isOpen) => {
  if (isOpen) {
    previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    return
  }

  const target = previouslyFocused
  previouslyFocused = null
  if (!target || !target.isConnected) return

  void nextTick(() => {
    if (!isSidebarOpen.value && target.isConnected) target.focus()
  })
})

// --- PWA-05: Auth resilience + storage persistence ---
onMounted(async () => {
  // navigator.storage.persist(): iOS 7-day localStorage eviction mitigation.
  // Optional-chain guard: navigator.storage is undefined on iOS < 17 and older browsers.
  // Best-effort only — do NOT show UI based on the return value.
  if (navigator.storage?.persist) {
    try {
      await navigator.storage.persist()
    } catch {
      // Silently ignore — graceful degradation
    }
  }

  // pb.authStore.isValid: synchronous JWT expiry check (does not hit the network).
  // This complements the router guard, which only checks the stored user record.
  if (!pb.authStore.isValid) {
    const evictionMessage =
      isIosSafari() || isStandalone.value
        ? 'iOS may have cleared local data after 7 days without opening the app. Please sign in again. Tip: pin Kaheeta to your home screen to prevent this.'
        : 'Your session has expired. Please sign in again.'
    toast.info(evictionMessage)
    await router.push({
      name: 'login',
      query: { redirect: route.fullPath },
    })
    return
  }

  // Auto-post due recurring rules once per session. Fire-and-forget: a failure
  // must never block the wallet shell or the Overview. Known limitation: this
  // races the first view's own reads, so the dashboard can show pre-post
  // balances until the next navigation; awaiting it before render is a
  // follow-up (see the Phase 4 execution log).
  void postDueRecurringTransactions()
})
</script>

<template>
  <div class="wallet-shell wallecx-root" :class="{ 'is-collapsed': isSidebarCollapsed }">
    <aside
      id="wallet-nav"
      class="wallet-sidebar"
      :class="{ 'is-collapsed': isSidebarCollapsed }"
      aria-label="Wallet navigation"
    >
      <div class="wallet-sidebar-header">
        <button
          type="button"
          class="wallet-sidebar-toggle"
          :aria-label="
            isSidebarCollapsed ? 'Expand wallet navigation' : 'Collapse wallet navigation'
          "
          :title="isSidebarCollapsed ? 'Expand wallet navigation' : 'Collapse wallet navigation'"
          :aria-expanded="!isSidebarCollapsed"
          aria-controls="wallet-nav"
          @click="toggleSidebarCollapsed"
        >
          <iconify-icon
            :icon="isSidebarCollapsed ? 'mdi:menu' : 'mdi:menu-open'"
            width="20"
            height="20"
            aria-hidden="true"
          ></iconify-icon>
        </button>
      </div>
      <WalletNavList :collapsed="isSidebarCollapsed" />
    </aside>

    <div class="wallet-main">
      <RouterView v-slot="{ Component }">
        <Suspense>
          <component :is="Component" />
          <template #fallback>
            <WallecxSkeleton :variant="route.meta.skeleton ?? 'expense-row'" :count="3" />
          </template>
        </Suspense>
      </RouterView>
    </div>

    <Drawer
      id="wallet-nav-drawer"
      v-model:visible="isSidebarOpen"
      position="left"
      modal
      dismissable
      block-scroll
      class="wallet-nav-drawer"
      aria-label="Wallet navigation"
    >
      <WalletNavList @navigate="closeSidebar" />
    </Drawer>

    <ConfirmDialog />
  </div>
  <PwaInstallBanner />
</template>

<style scoped>
.wallet-shell {
  --wallet-sidebar-width: 240px;
  display: flex;
  flex: 1;
  min-height: 0;
}

.wallet-shell.is-collapsed {
  --wallet-sidebar-width: 72px;
}

.wallet-sidebar {
  display: none;
}

.wallet-sidebar-header {
  display: flex;
  justify-content: flex-end;
  padding: 0.5rem 0.5rem 0;
}

.wallet-sidebar.is-collapsed .wallet-sidebar-header {
  justify-content: center;
}

.wallet-sidebar-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: none;
  border-radius: 0.5rem;
  background: transparent;
  color: var(--color-typo-body);
  cursor: pointer;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}

.wallet-sidebar-toggle:hover {
  background: var(--color-surface-card-2);
  color: var(--color-typo-heading);
}

.wallet-sidebar-toggle:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 2px;
}

.wallet-main {
  flex: 1;
  min-width: 0;
  padding: 1rem;
  padding-left: max(1rem, env(safe-area-inset-left));
  padding-right: max(1rem, env(safe-area-inset-right));
  padding-bottom: max(1rem, env(safe-area-inset-bottom));
}

@media (min-width: 1024px) {
  .wallet-sidebar {
    display: block;
    flex: 0 0 var(--wallet-sidebar-width);
    width: var(--wallet-sidebar-width);
    position: sticky;
    top: var(--kaheeta-navbar-height);
    align-self: flex-start;
    max-height: calc(100dvh - var(--kaheeta-navbar-height));
    height: calc(100dvh - var(--kaheeta-navbar-height));
    overflow-y: auto;
    overflow-x: hidden;
    background: var(--color-surface-card);
    border-right: 1px solid var(--color-surface-divider);
    overscroll-behavior: contain;
    transition:
      width 0.18s ease,
      flex-basis 0.18s ease;
  }

  .wallet-main {
    padding: 1.5rem 2rem;
    padding-left: max(2rem, env(safe-area-inset-left));
    padding-right: max(2rem, env(safe-area-inset-right));
    padding-bottom: max(1.5rem, env(safe-area-inset-bottom));
  }
}
</style>
