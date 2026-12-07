<script setup lang="ts">
interface GroupBalanceLine {
  currency: string
  owedToYou: string
  youOwe: string
  net: string
  isNegative: boolean
  hasOwedToYou: boolean
  hasYouOwe: boolean
}

withDefaults(
  defineProps<{
    isLoading: boolean
    error: string | null
    primary: GroupBalanceLine | null
    others: GroupBalanceLine[]
  }>(),
  { error: null, primary: null },
)

defineEmits<{ retry: [] }>()
</script>

<template>
  <section class="group-card" aria-labelledby="group-balances-title">
    <header class="group-header">
      <div class="group-heading">
        <h2 id="group-balances-title" class="group-title">Group balances</h2>
        <p class="group-subtitle">Shared expenses, per currency.</p>
      </div>
      <RouterLink :to="{ name: 'wallet-groups' }" class="group-link">View groups</RouterLink>
    </header>

    <div v-if="isLoading" class="group-loading" aria-busy="true" aria-label="Loading group balances">
      <span class="group-skeleton"></span>
      <span class="group-skeleton group-skeleton-short"></span>
    </div>

    <div v-else-if="error" class="group-error" role="alert">
      <iconify-icon
        icon="mdi:alert-circle-outline"
        width="20"
        height="20"
        aria-hidden="true"
      ></iconify-icon>
      <p class="group-error-text">{{ error }}</p>
      <Button label="Retry" icon="pi pi-refresh" size="small" severity="secondary" outlined @click="$emit('retry')" />
    </div>

    <template v-else>
      <div v-if="primary" class="group-primary">
        <div class="group-primary-head">
          <span class="group-currency">{{ primary.currency }}</span>
          <span class="group-net" :class="{ 'is-negative': primary.isNegative }">
            {{ primary.net }}
          </span>
        </div>
        <dl class="group-totals">
          <div class="group-total">
            <dt class="group-total-label">Owed to you</dt>
            <dd class="group-total-value" :class="{ 'is-positive': primary.hasOwedToYou }">
              {{ primary.owedToYou }}
            </dd>
          </div>
          <div class="group-total">
            <dt class="group-total-label">You owe</dt>
            <dd class="group-total-value" :class="{ 'is-negative': primary.hasYouOwe }">
              {{ primary.youOwe }}
            </dd>
          </div>
        </dl>
      </div>

      <ul v-if="others.length" class="group-others">
        <li v-for="line in others" :key="line.currency" class="group-other-row">
          <div class="group-other-head">
            <span class="group-currency">{{ line.currency }}</span>
            <span class="group-other-net" :class="{ 'is-negative': line.isNegative }">
              Net {{ line.net }}
            </span>
          </div>
          <div class="group-other-values">
            <span>Owed to you <strong :class="{ 'is-positive': line.hasOwedToYou }">{{ line.owedToYou }}</strong></span>
            <span>You owe <strong :class="{ 'is-negative': line.hasYouOwe }">{{ line.youOwe }}</strong></span>
          </div>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.group-card {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1.25rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.group-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem 1rem;
}

.group-heading {
  min-width: 0;
}

.group-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--color-typo-heading);
}

.group-subtitle {
  margin: 0.125rem 0 0;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
}

.group-link {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--color-typo-link);
  text-decoration: none;
}

.group-link:hover {
  text-decoration: underline;
}

.group-link:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 2px;
  border-radius: 0.25rem;
}

.group-primary {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.875rem;
  border-radius: 0.625rem;
  background: var(--color-brand-accent-light);
  min-width: 0;
}

.group-primary-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
}

.group-currency {
  font-size: 0.75rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: var(--color-typo-muted);
}

.group-net {
  font-size: 1.125rem;
  font-weight: 700;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
  text-align: right;
}

.group-net.is-negative,
.group-other-net.is-negative,
.group-total-value.is-negative {
  color: var(--color-status-error);
}

.group-totals {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.5rem;
  margin: 0;
}

.group-total {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-width: 0;
}

.group-total-label {
  font-size: 0.75rem;
  color: var(--color-typo-muted);
}

.group-total-value {
  margin: 0;
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.is-positive {
  color: var(--color-status-success);
}

.group-totals .is-positive,
.group-total-value.is-positive {
  color: var(--color-status-success);
}

.group-others {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
}

.group-other-row {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  padding-top: 0.5rem;
  border-top: 1px solid var(--color-surface-divider);
  min-width: 0;
}

.group-other-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
}

.group-other-net {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
  text-align: right;
}

.group-other-values {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
  font-size: 0.75rem;
  color: var(--color-typo-muted);
}

.group-other-values strong {
  font-weight: 600;
}

.group-loading {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.group-skeleton {
  display: block;
  height: 0.875rem;
  width: min(70%, 18rem);
  border-radius: 0.5rem;
  background: var(--color-surface-card-2);
  animation: group-pulse 1.4s ease-in-out infinite;
}

.group-skeleton-short {
  width: min(45%, 12rem);
}

@keyframes group-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.55;
  }
}

@media (prefers-reduced-motion: reduce) {
  .group-skeleton {
    animation: none;
  }
}

.group-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.75rem;
  color: var(--color-typo-body);
}

.group-error-text {
  margin: 0;
  flex: 1 1 10rem;
  font-size: 0.875rem;
}
</style>
