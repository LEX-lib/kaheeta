<script setup lang="ts">
interface AccountStripItem {
  id: string
  name: string
  typeLabel: string
  balance: string
  isNegative: boolean
  icon: string
  color: string
}

const props = withDefaults(defineProps<{ items: AccountStripItem[]; hasMore?: boolean }>(), {
  hasMore: false,
})
</script>

<template>
  <section class="accounts-card" aria-labelledby="accounts-strip-title">
    <header class="accounts-header">
      <h2 id="accounts-strip-title" class="accounts-title">Accounts</h2>
      <RouterLink v-if="props.hasMore" :to="{ name: 'wallet-accounts' }" class="accounts-link">
        View all
      </RouterLink>
    </header>

    <ul class="accounts-scroll">
      <li v-for="item in items" :key="item.id" class="accounts-item">
        <RouterLink
          :to="{ name: 'wallet-accounts' }"
          class="account-card"
          :aria-label="`${item.name}, ${item.typeLabel}, ${item.balance}`"
        >
          <span
            class="account-icon"
            :style="item.color ? { background: item.color } : undefined"
            aria-hidden="true"
          >
            <iconify-icon :icon="item.icon" width="20" height="20"></iconify-icon>
          </span>
          <span class="account-body">
            <span class="account-name">{{ item.name }}</span>
            <span class="account-type">{{ item.typeLabel }}</span>
          </span>
          <span class="account-balance" :class="{ 'is-negative': item.isNegative }">
            {{ item.balance }}
          </span>
        </RouterLink>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.accounts-card {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1.25rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.accounts-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
}

.accounts-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--color-typo-heading);
}

.accounts-link {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--color-typo-link);
  text-decoration: none;
}

.accounts-link:hover {
  text-decoration: underline;
}

.accounts-link:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 2px;
  border-radius: 0.25rem;
}

.accounts-scroll {
  list-style: none;
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(13.5rem, 72%);
  gap: 0.625rem;
  margin: 0;
  padding: 0 0 0.25rem;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scroll-snap-type: x mandatory;
  -webkit-overflow-scrolling: touch;
}

.accounts-item {
  min-width: 0;
  scroll-snap-align: start;
}

.account-card {
  display: grid;
  grid-template-columns: auto 1fr;
  grid-template-areas:
    'icon body'
    'icon balance';
  align-items: center;
  gap: 0.125rem 0.625rem;
  height: 100%;
  min-height: 44px;
  padding: 0.75rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.625rem;
  background: var(--color-surface-card-2);
  color: var(--color-typo-body);
  text-decoration: none;
}

.account-card:hover {
  border-color: var(--color-brand-accent);
}

.account-card:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 2px;
}

.account-icon {
  grid-area: icon;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.25rem;
  height: 2.25rem;
  border-radius: 999px;
  background: var(--color-brand-accent-light);
  color: var(--color-brand-accent);
}

.account-body {
  grid-area: body;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.account-name {
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--color-typo-heading);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-type {
  font-size: 0.75rem;
  color: var(--color-typo-muted);
}

.account-balance {
  grid-area: balance;
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.account-balance.is-negative {
  color: var(--color-status-error);
}

@media (min-width: 768px) {
  .accounts-scroll {
    grid-auto-flow: row;
    grid-auto-columns: auto;
    grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
    overflow-x: visible;
    padding-bottom: 0;
  }
}
</style>
