import { ref } from 'vue'

/**
 * Shared wallet navigation state.
 *
 * Module-scope singletons so the navbar hamburger (which lives in the app
 * shell) and `WalletLayout` (which owns the sidebar + Drawer) read the same
 * refs without props.
 *
 * Two independent states:
 * - `isSidebarOpen`     mobile Drawer visibility (<1024px)
 * - `isSidebarCollapsed` desktop icon-rail preference (>=1024px), persisted
 */
const isSidebarOpen = ref(false)

const SIDEBAR_COLLAPSED_KEY = 'kaheeta:sidebar-collapsed'

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'
  } catch {
    // localStorage unavailable (private mode / quota) — default expanded.
    return false
  }
}

const isSidebarCollapsed = ref(readCollapsed())

function openSidebar(): void {
  isSidebarOpen.value = true
}

function closeSidebar(): void {
  isSidebarOpen.value = false
}

function toggleSidebar(): void {
  isSidebarOpen.value = !isSidebarOpen.value
}

function setSidebarCollapsed(value: boolean): void {
  isSidebarCollapsed.value = value
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, value ? '1' : '0')
  } catch {
    // Non-fatal: the in-memory state still works for this session.
  }
}

function toggleSidebarCollapsed(): void {
  setSidebarCollapsed(!isSidebarCollapsed.value)
}

export function useWalletNav() {
  return {
    isSidebarOpen,
    isSidebarCollapsed,
    openSidebar,
    closeSidebar,
    toggleSidebar,
    setSidebarCollapsed,
    toggleSidebarCollapsed,
  }
}
