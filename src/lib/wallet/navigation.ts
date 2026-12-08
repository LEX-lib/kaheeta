/**
 * Wallet navigation model.
 *
 * Pure data — deliberately does NOT import the router. The router owns route
 * names; this module owns the sidebar structure and the deep-link action map.
 * Tests assert both stay in sync with `src/router/index.ts`.
 */

export type WalletSectionIcon =
  | 'mdi:view-dashboard-outline'
  | 'mdi:bank'
  | 'mdi:cash-multiple'
  | 'mdi:piggy-bank-outline'
  | 'mdi:chart-timeline-variant'
  | 'mdi:chart-areaspline'
  | 'mdi:card-account-details-outline'
  | 'mdi:needle'
  | 'mdi:checkbox-marked-circle-outline'
  | 'mdi:note-text-outline'
  | 'mdi:account-group'

export interface WalletNavItem {
  label: string
  icon: WalletSectionIcon
  routeName: string
}

export interface WalletNavSection {
  label: string | null
  items: WalletNavItem[]
}

export const WALLET_NAV_SECTIONS: WalletNavSection[] = [
  {
    label: null,
    items: [{ label: 'Overview', icon: 'mdi:view-dashboard-outline', routeName: 'wallet' }],
  },
  {
    label: 'Money',
    items: [
      { label: 'Accounts', icon: 'mdi:bank', routeName: 'wallet-accounts' },
      { label: 'Transactions', icon: 'mdi:cash-multiple', routeName: 'wallet-transactions' },
      { label: 'Budgets', icon: 'mdi:piggy-bank-outline', routeName: 'wallet-budgets' },
      {
        label: 'Forecast',
        icon: 'mdi:chart-timeline-variant',
        routeName: 'wallet-forecast',
      },
      { label: 'Insights', icon: 'mdi:chart-areaspline', routeName: 'wallet-insights' },
    ],
  },
  {
    label: 'Wallet',
    items: [
      {
        label: 'Membership Cards',
        icon: 'mdi:card-account-details-outline',
        routeName: 'wallet-memberships',
      },
      { label: 'Vaccinations', icon: 'mdi:needle', routeName: 'wallet-vaccinations' },
      {
        label: 'Checklists',
        icon: 'mdi:checkbox-marked-circle-outline',
        routeName: 'wallet-checklists',
      },
      { label: 'Notes', icon: 'mdi:note-text-outline', routeName: 'wallet-notes' },
    ],
  },
  {
    label: 'Shared',
    items: [{ label: 'Groups', icon: 'mdi:account-group', routeName: 'wallet-groups' }],
  },
]

/**
 * Deep-link actions (`?action=…`) → the route that owns the dialog/handler.
 * Cleared from the URL by WalletLayout once the target section is mounted.
 */
export const ACTION_ROUTE_MAP: Record<string, string> = {
  'add-account': 'wallet-accounts',
  'add-expense': 'wallet-transactions',
  'open-reports': 'wallet-transactions',
  'add-budget': 'wallet-budgets',
  'add-recurring': 'wallet-forecast',
  'add-vaccination': 'wallet-vaccinations',
  'add-membership': 'wallet-memberships',
  'add-checklist': 'wallet-checklists',
  'create-group': 'wallet-groups',
  'open-notes': 'wallet-notes',
}

/** Actions that only navigate and never open a dialog. */
export const NAVIGATION_ONLY_ACTIONS: ReadonlySet<string> = new Set(['open-notes'])
