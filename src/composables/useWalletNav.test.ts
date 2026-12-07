import { beforeEach, describe, expect, it, vi } from 'vitest'

const STORAGE_KEY = 'kaheeta:sidebar-collapsed'

beforeEach(() => {
  localStorage.clear()
  vi.resetModules()
})

describe('useWalletNav', () => {
  it('defaults to an expanded desktop sidebar', async () => {
    const { useWalletNav } = await import('./useWalletNav')

    expect(useWalletNav().isSidebarCollapsed.value).toBe(false)
  })

  it('seeds the collapsed state from localStorage', async () => {
    localStorage.setItem(STORAGE_KEY, '1')
    const { useWalletNav } = await import('./useWalletNav')

    expect(useWalletNav().isSidebarCollapsed.value).toBe(true)
  })

  it('persists toggle changes', async () => {
    const { useWalletNav } = await import('./useWalletNav')
    const nav = useWalletNav()

    nav.toggleSidebarCollapsed()
    expect(nav.isSidebarCollapsed.value).toBe(true)
    expect(localStorage.getItem(STORAGE_KEY)).toBe('1')

    nav.toggleSidebarCollapsed()
    expect(nav.isSidebarCollapsed.value).toBe(false)
    expect(localStorage.getItem(STORAGE_KEY)).toBe('0')
  })

  it('keeps drawer state independent from the collapsed rail', async () => {
    const { useWalletNav } = await import('./useWalletNav')
    const nav = useWalletNav()

    nav.toggleSidebarCollapsed()
    expect(nav.isSidebarOpen.value).toBe(false)

    nav.toggleSidebar()
    expect(nav.isSidebarOpen.value).toBe(true)
    expect(nav.isSidebarCollapsed.value).toBe(true)
  })
})
