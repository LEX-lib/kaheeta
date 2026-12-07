<script setup lang="ts">
import { useRouter } from 'vue-router'

interface QuickAction {
  label: string
  icon: string
  routeName: string
  action: string
}

const router = useRouter()

const actions: QuickAction[] = [
  {
    label: 'Add expense',
    icon: 'mdi:cash-multiple',
    routeName: 'wallet-transactions',
    action: 'add-expense',
  },
  {
    label: 'Open reports',
    icon: 'mdi:chart-bar',
    routeName: 'wallet-transactions',
    action: 'open-reports',
  },
  {
    label: 'Add membership',
    icon: 'mdi:card-account-details-outline',
    routeName: 'wallet-memberships',
    action: 'add-membership',
  },
  {
    label: 'Add vaccination',
    icon: 'mdi:needle',
    routeName: 'wallet-vaccinations',
    action: 'add-vaccination',
  },
]

function run(action: QuickAction): void {
  void router.push({ name: action.routeName, query: { action: action.action } })
}
</script>

<template>
  <section class="quick-card">
    <h2 class="quick-title">Quick actions</h2>
    <div class="quick-grid">
      <button
        v-for="action in actions"
        :key="action.label"
        type="button"
        class="quick-action"
        @click="run(action)"
      >
        <iconify-icon :icon="action.icon" width="22" height="22" aria-hidden="true"></iconify-icon>
        <span>{{ action.label }}</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.quick-card {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1.25rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
}

.quick-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--color-typo-heading);
}

.quick-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.625rem;
}

@media (min-width: 768px) {
  .quick-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

.quick-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  min-height: 44px;
  padding: 0.625rem 0.75rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.625rem;
  background: var(--color-surface-card);
  color: var(--color-typo-heading);
  font-size: 0.875rem;
  font-weight: 600;
  cursor: pointer;
  transition:
    background 0.15s ease,
    border-color 0.15s ease;
}

.quick-action:hover {
  background: var(--color-surface-card-2);
  border-color: var(--color-brand-accent);
}

.quick-action:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 2px;
}
</style>
