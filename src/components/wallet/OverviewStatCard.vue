<script setup lang="ts">
export type StatTone = 'default' | 'warning' | 'danger' | 'success'

withDefaults(
  defineProps<{
    title: string
    value: string
    helper?: string | null
    tone?: StatTone
  }>(),
  { helper: null, tone: 'default' },
)
</script>

<template>
  <section class="stat-card" :class="`tone-${tone}`">
    <p class="stat-title">{{ title }}</p>
    <p class="stat-value">{{ value }}</p>
    <p v-if="helper" class="stat-helper">{{ helper }}</p>
    <slot />
  </section>
</template>

<style scoped>
.stat-card {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 1.25rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.stat-title {
  margin: 0;
  font-size: 0.8125rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.stat-value {
  margin: 0;
  font-size: clamp(1.5rem, 1.2rem + 1vw, 2rem);
  font-weight: 700;
  line-height: 1.15;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.stat-helper {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--color-typo-muted);
}

.tone-warning .stat-helper {
  color: var(--color-status-warning);
  font-weight: 600;
}

.tone-danger .stat-helper {
  color: var(--color-status-error);
  font-weight: 600;
}

.tone-success .stat-helper {
  color: var(--color-status-success);
  font-weight: 600;
}
</style>
