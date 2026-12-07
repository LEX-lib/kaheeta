import { ref } from 'vue'
import { pb } from '@/lib/pocketbase'
import { instrumentedGetFullList } from '@/lib/pocketbase/perfInstrument'
import { computeBalances } from '@/lib/wallecx/balances'
import { aggregateBalances, type GroupBalanceTotals } from '@/lib/finance/groupBalances'
import type { SplitExpense, SplitShare } from '@/types/wallecx/splits/types'

/**
 * Load the current user's shared-expense balances and roll them up per
 * currency for the Overview page.
 *
 * The composable owns its own state and performs no hidden fetch — the page
 * that owns the data source triggers `reload()` (Overview calls it once on
 * mount and again from the card's retry action).
 */
export function useGroupBalances() {
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  const totals = ref<GroupBalanceTotals>({ byCurrency: {} })

  async function reload(): Promise<void> {
    const currentUserId = pb.authStore.record?.id
    if (!currentUserId) {
      totals.value = { byCurrency: {} }
      error.value = null
      isLoading.value = false
      return
    }

    isLoading.value = true
    error.value = null

    try {
      const [expenses, shares] = await Promise.all([
        instrumentedGetFullList<SplitExpense>('kaheeta_split_expenses', {
          filter: pb.filter('deleted_at = ""'),
          requestKey: 'overview-split-expenses',
        }),
        instrumentedGetFullList<SplitShare>('kaheeta_split_shares', {
          filter: pb.filter('expense.deleted_at = ""'),
          requestKey: 'overview-split-shares',
        }),
      ])

      totals.value = aggregateBalances(computeBalances(expenses, shares, currentUserId))
    } catch (err) {
      console.error('useGroupBalances: load failed', err)
      error.value = "Couldn't load group balances."
      totals.value = { byCurrency: {} }
    } finally {
      isLoading.value = false
    }
  }

  return { isLoading, error, totals, reload }
}
