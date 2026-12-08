import type { FinanceCategory } from '@/types/finance/categories/types'

/** Strip read-only fields before create/update on `kaheeta_categories`. */
export function mapToUpdateFinanceCategory(record: FinanceCategory): {
  name: string
  kind: FinanceCategory['kind']
  icon: string
  color: string
  archived: boolean
} {
  return {
    name: record.name,
    kind: record.kind,
    icon: record.icon ?? '',
    color: record.color ?? '',
    archived: record.archived,
  }
}
