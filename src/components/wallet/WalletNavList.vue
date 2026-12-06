<script setup lang="ts">
import { useRoute } from 'vue-router'
import { WALLET_NAV_SECTIONS } from '@/lib/wallet/navigation'

/**
 * Shared nav list rendered in the persistent desktop sidebar and inside the
 * mobile Drawer. Emits `navigate` so the Drawer can close itself.
 *
 * `collapsed` turns the desktop sidebar into an icon rail: labels are visually
 * hidden but every link keeps its accessible name (aria-label + title).
 */
const props = withDefaults(defineProps<{ collapsed?: boolean }>(), { collapsed: false })
const emit = defineEmits<{ navigate: [] }>()

const route = useRoute()

function isActive(routeName: string): boolean {
  return route.name === routeName
}
</script>

<template>
  <nav class="wallet-nav" :class="{ 'is-collapsed': props.collapsed }">
    <div
      v-for="(section, index) in WALLET_NAV_SECTIONS"
      :key="section.label ?? `top-${index}`"
      class="wallet-nav-section"
    >
      <p v-if="section.label" class="wallet-nav-label">{{ section.label }}</p>

      <RouterLink
        v-for="item in section.items"
        :key="item.routeName"
        :to="{ name: item.routeName }"
        class="wallet-nav-link"
        :class="{ 'is-active': isActive(item.routeName) }"
        :aria-current="isActive(item.routeName) ? 'page' : undefined"
        :aria-label="props.collapsed ? item.label : undefined"
        :title="props.collapsed ? item.label : undefined"
        @click="emit('navigate')"
      >
        <iconify-icon :icon="item.icon" width="20" height="20" aria-hidden="true"></iconify-icon>
        <span class="wallet-nav-text">{{ item.label }}</span>
      </RouterLink>
    </div>
  </nav>
</template>

<style scoped>
.wallet-nav {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.75rem;
}

.wallet-nav-section {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
}

.wallet-nav-section + .wallet-nav-section {
  margin-top: 0.75rem;
}

.wallet-nav-label {
  margin: 0 0 0.25rem;
  padding: 0 0.75rem;
  font-size: 0.6875rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.wallet-nav-link {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-height: 44px;
  padding: 0 0.75rem;
  border-radius: 0.5rem;
  color: var(--color-typo-body);
  font-size: 0.9375rem;
  font-weight: 500;
  text-decoration: none;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}

.wallet-nav-link:hover {
  background: var(--color-surface-card-2);
  color: var(--color-typo-heading);
}

.wallet-nav-link:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 2px;
}

.wallet-nav-link.is-active {
  background: color-mix(in srgb, var(--color-brand-accent) 14%, transparent);
  color: var(--color-typo-heading);
  font-weight: 600;
}

.wallet-nav-link.is-active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  width: 3px;
  height: 1.5rem;
  border-radius: 999px;
  background: var(--color-brand-accent);
  transform: translateY(-50%);
}

.wallet-nav-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* --- Collapsed desktop rail --- */
.wallet-nav.is-collapsed {
  padding: 0.5rem;
}

.wallet-nav.is-collapsed .wallet-nav-label,
.wallet-nav.is-collapsed .wallet-nav-text {
  display: none;
}

.wallet-nav.is-collapsed .wallet-nav-link {
  justify-content: center;
  padding: 0;
}

.wallet-nav.is-collapsed .wallet-nav-section + .wallet-nav-section {
  margin-top: 0.5rem;
  padding-top: 0.5rem;
  border-top: 1px solid var(--color-surface-divider);
}
</style>
