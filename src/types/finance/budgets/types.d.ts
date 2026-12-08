import type { RecordModel } from 'pocketbase'

export type BudgetPeriod = 'monthly' | 'yearly'

/** A category budget (collection: `kaheeta_budgets`). */
export interface FinanceBudget extends RecordModel {
  id: string
  created: string
  updated: string
  user: string
  /** Denormalized expense category name. */
  category: string
  period: BudgetPeriod
  /** Integer minor units. */
  amount: number
  currency: string
  legacy_id?: string
}

export type AddFinanceBudget = Omit<FinanceBudget, 'id' | 'created' | 'updated' | 'user'>
