import { ref } from 'vue'

/**
 * Cross-route deep-link action handoff.
 *
 * `WalletLayout` decodes `?action=…` into this singleton and navigates; the
 * destination section's `watch(pendingAction, …, { immediate: true })` consumes
 * and clears it. The ref survives the async child mount, which is why this
 * replaces the old prop + double-`nextTick` handoff in the Tabs shell.
 */
const pendingAction = ref<string | null>(null)

export function useWalletAction() {
  function setPendingAction(action: string | null): void {
    pendingAction.value = action
  }

  function clearPendingAction(): void {
    pendingAction.value = null
  }

  return { pendingAction, setPendingAction, clearPendingAction }
}
