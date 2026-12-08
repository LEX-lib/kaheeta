import type { BalanceSummary } from '@/types/wallecx/splits/types'

/**
 * Per-currency totals of the current user's group balances.
 *
 * `owedToYou` and `youOwe` are positive magnitudes in integer minor units;
 * `net` is signed (positive = the group owes you). Balances are **never**
 * netted across currencies — each currency keeps its own bucket.
 */
export interface CurrencyBalanceTotals {
  owedToYou: number
  youOwe: number
  net: number
}

export interface GroupBalanceTotals {
  byCurrency: Record<string, CurrencyBalanceTotals>
}

/**
 * Roll a list of per-person balances up into totals per currency.
 *
 * Positive `amount` means the other person owes you, negative means you owe
 * them. Zero and non-finite amounts contribute nothing.
 */
export function aggregateBalances(balances: BalanceSummary[]): GroupBalanceTotals {
  const byCurrency: Record<string, CurrencyBalanceTotals> = {}

  for (const balance of balances) {
    const amount = balance.amount
    if (!Number.isFinite(amount) || amount === 0) continue

    const currency = balance.currency
    const totals = byCurrency[currency] ?? { owedToYou: 0, youOwe: 0, net: 0 }

    if (amount > 0) {
      totals.owedToYou += amount
    } else {
      totals.youOwe += Math.abs(amount)
    }
    totals.net = totals.owedToYou - totals.youOwe

    byCurrency[currency] = totals
  }

  return { byCurrency }
}
