import { ref } from 'vue'

/**
 * Shared mobile-navigation drawer state.
 *
 * Module-scope singleton so the navbar hamburger (which lives in the app shell)
 * and `WalletLayout` (which owns the Drawer) read the same ref without props.
 */
const isSidebarOpen = ref(false)

function openSidebar(): void {
  isSidebarOpen.value = true
}

function closeSidebar(): void {
  isSidebarOpen.value = false
}

function toggleSidebar(): void {
  isSidebarOpen.value = !isSidebarOpen.value
}

export function useWalletNav() {
  return {
    isSidebarOpen,
    openSidebar,
    closeSidebar,
    toggleSidebar,
  }
}
