import { describe, it, expect } from 'vitest'
import router from '@/router'
import {
  ACTION_ROUTE_MAP,
  WALLET_NAV_SECTIONS,
  type WalletNavItem,
} from './navigation'

const navItems: WalletNavItem[] = WALLET_NAV_SECTIONS.flatMap((section) => section.items)

describe('wallet navigation model', () => {
  it('has unique route names across every section', () => {
    const names = navItems.map((item) => item.routeName)
    expect(new Set(names).size).toBe(names.length)
  })

  it('includes the expected labels, icons, and grouping', () => {
    expect(WALLET_NAV_SECTIONS.map((s) => s.label)).toEqual([
      null,
      'Money',
      'Wallet',
      'Shared',
    ])
    expect(navItems.map((item) => item.label)).toEqual([
      'Overview',
      'Accounts',
      'Transactions',
      'Budgets',
      'Forecast',
      'Insights',
      'Membership Cards',
      'Vaccinations',
      'Checklists',
      'Notes',
      'Groups',
    ])
    expect(navItems.map((item) => item.icon)).toEqual([
      'mdi:view-dashboard-outline',
      'mdi:bank',
      'mdi:cash-multiple',
      'mdi:piggy-bank-outline',
      'mdi:chart-timeline-variant',
      'mdi:chart-areaspline',
      'mdi:card-account-details-outline',
      'mdi:needle',
      'mdi:checkbox-marked-circle-outline',
      'mdi:note-text-outline',
      'mdi:account-group',
    ])
  })

  it('only references routes that exist in the router', () => {
    const routeNames = new Set(router.getRoutes().map((route) => route.name))

    for (const item of navItems) {
      expect(routeNames.has(item.routeName), `${item.routeName} missing from router`).toBe(true)
    }
  })

  it('maps every deep-link action to a known navigation route', () => {
    const navRouteNames = new Set(navItems.map((item) => item.routeName))

    for (const [action, routeName] of Object.entries(ACTION_ROUTE_MAP)) {
      expect(navRouteNames.has(routeName), `${action} → ${routeName} is not a nav route`).toBe(
        true,
      )
    }
  })

  it('covers every action the shell advertises', () => {
    expect(Object.keys(ACTION_ROUTE_MAP).sort()).toEqual([
      'add-account',
      'add-budget',
      'add-checklist',
      'add-expense',
      'add-membership',
      'add-recurring',
      'add-vaccination',
      'create-group',
      'open-notes',
      'open-reports',
    ])
  })
})
