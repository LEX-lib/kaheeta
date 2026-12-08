<script setup lang="ts">
interface OtherCurrencySummary {
  currency: string
  netWorth: string
  assets: string
  liabilities: string
  isNegative: boolean
}

withDefaults(
  defineProps<{
    isLoading: boolean
    error: string | null
    hasAccounts: boolean
    netWorth: string
    assets: string
    liabilities: string
    isNegative: boolean
    otherCurrencies: OtherCurrencySummary[]
  }>(),
  { error: null },
)

defineEmits<{ retry: [] }>()
</script>

<template>
  <section class="net-worth-card" aria-labelledby="net-worth-title">
    <header class="nw-header">
      <div class="nw-heading">
        <h2 id="net-worth-title" class="nw-title">Net worth</h2>
        <p class="nw-subtitle">Everything you own, minus what you owe.</p>
      </div>
      <div v-if="hasAccounts && !isLoading" class="nw-links">
        <RouterLink :to="{ name: 'wallet-insights' }" class="nw-link">View history</RouterLink>
        <RouterLink :to="{ name: 'wallet-accounts' }" class="nw-link">
          Manage accounts
        </RouterLink>
      </div>
    </header>

    <div v-if="isLoading" class="nw-loading" aria-busy="true" aria-label="Loading net worth">
      <span class="nw-skeleton nw-skeleton-value"></span>
      <span class="nw-skeleton nw-skeleton-line"></span>
    </div>

    <div v-else-if="error" class="nw-error" role="alert">
      <iconify-icon
        icon="mdi:alert-circle-outline"
        width="22"
        height="22"
        aria-hidden="true"
      ></iconify-icon>
      <p class="nw-error-text">{{ error }}</p>
      <Button label="Retry" icon="pi pi-refresh" size="small" severity="secondary" outlined @click="$emit('retry')" />
    </div>

    <div v-else-if="!hasAccounts" class="nw-empty">
      <p class="nw-empty-title">No accounts yet</p>
      <p class="nw-empty-copy">
        Add a cash, bank, e-wallet, or credit account to see your net worth.
      </p>
      <RouterLink :to="{ name: 'wallet-accounts' }" class="nw-cta">
        <iconify-icon icon="mdi:plus" width="18" height="18" aria-hidden="true"></iconify-icon>
        Add your first account
      </RouterLink>
    </div>

    <template v-else>
      <div class="nw-hero">
        <p class="nw-value" :class="{ 'is-negative': isNegative }">{{ netWorth }}</p>
        <p class="nw-split">
          <span class="nw-split-item">Assets <strong>{{ assets }}</strong></span>
          <span class="nw-split-divider" aria-hidden="true">·</span>
          <span class="nw-split-item">Liabilities <strong>{{ liabilities }}</strong></span>
        </p>
      </div>

      <ul v-if="otherCurrencies.length" class="nw-other">
        <li v-for="line in otherCurrencies" :key="line.currency" class="nw-other-row">
          <div class="nw-other-main">
            <span class="nw-other-currency">{{ line.currency }}</span>
            <span class="nw-other-value" :class="{ 'is-negative': line.isNegative }">
              {{ line.netWorth }}
            </span>
          </div>
          <p class="nw-other-split">
            Assets {{ line.assets }}
            <span aria-hidden="true">·</span>
            Liabilities {{ line.liabilities }}
          </p>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.net-worth-card {
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
  padding: 1.25rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background:
    linear-gradient(135deg, var(--color-brand-accent-light), transparent 62%),
    var(--color-surface-card);
  min-width: 0;
}

.nw-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem 1rem;
}

.nw-heading {
  min-width: 0;
}

.nw-title {
  margin: 0;
  font-size: 0.8125rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.nw-subtitle {
  margin: 0.125rem 0 0;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
}

.nw-links {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem 0.875rem;
}

.nw-link {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--color-typo-link);
  text-decoration: none;
}

.nw-link:hover {
  text-decoration: underline;
}

.nw-link:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 2px;
  border-radius: 0.25rem;
}

.nw-hero {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-width: 0;
}

.nw-value {
  margin: 0;
  font-size: clamp(2rem, 1.6rem + 2vw, 2.75rem);
  font-weight: 700;
  line-height: 1.1;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.nw-value.is-negative,
.nw-other-value.is-negative {
  color: var(--color-status-error);
}

.nw-split {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.375rem;
  margin: 0.375rem 0 0;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
}

.nw-split-item strong {
  font-weight: 600;
  color: var(--color-typo-body);
}

.nw-split-divider {
  color: var(--color-typo-muted);
}

.nw-other {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0.625rem 0 0;
  border-top: 1px solid var(--color-surface-divider);
}

.nw-other-row {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-width: 0;
}

.nw-other-main {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
}

.nw-other-currency {
  font-size: 0.75rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--color-typo-muted);
}

.nw-other-value {
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
  text-align: right;
}

.nw-other-split {
  margin: 0;
  font-size: 0.75rem;
  color: var(--color-typo-muted);
  overflow-wrap: anywhere;
}

.nw-loading {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  padding: 0.25rem 0;
}

.nw-skeleton {
  display: block;
  border-radius: 0.5rem;
  background: var(--color-surface-card-2);
  animation: nw-pulse 1.4s ease-in-out infinite;
}

.nw-skeleton-value {
  width: min(60%, 16rem);
  height: 2.25rem;
}

.nw-skeleton-line {
  width: min(80%, 22rem);
  height: 0.875rem;
}

@keyframes nw-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.55;
  }
}

@media (prefers-reduced-motion: reduce) {
  .nw-skeleton {
    animation: none;
  }
}

.nw-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.75rem;
  color: var(--color-typo-body);
}

.nw-error-text {
  margin: 0;
  flex: 1 1 12rem;
  font-size: 0.875rem;
}

.nw-empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.25rem;
}

.nw-empty-title {
  margin: 0;
  font-weight: 600;
  color: var(--color-typo-heading);
}

.nw-empty-copy {
  margin: 0 0 0.25rem;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
  overflow-wrap: anywhere;
}

.nw-cta {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  min-height: 44px;
  padding: 0 0.875rem;
  border-radius: 0.625rem;
  background: var(--color-brand-accent);
  color: #1b1200;
  font-size: 0.875rem;
  font-weight: 600;
  text-decoration: none;
}

.nw-cta:hover {
  background: var(--color-brand-accent-hover);
}

.nw-cta:focus-visible {
  outline: 2px solid var(--color-brand-primary);
  outline-offset: 2px;
}
</style>
