import type { RecordModel } from 'pocketbase'

export type CategoryKind = 'expense' | 'income'

/** A suggested category (collection: `kaheeta_categories`). */
export interface FinanceCategory extends RecordModel {
  id: string
  created: string
  updated: string
  user: string
  name: string
  kind: CategoryKind
  icon?: string
  color?: string
  archived: boolean
}

export type AddFinanceCategory = Omit<FinanceCategory, 'id' | 'created' | 'updated' | 'user'>
