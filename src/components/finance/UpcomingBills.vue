<script setup lang="ts">
import { computed } from 'vue'
import dayjs, { type Dayjs } from 'dayjs'
import { formatMinorUnits } from '@/lib/finance/money'
import type { UpcomingItem } from '@/lib/finance/forecast'

/**
 * Upcoming scheduled items, grouped by week.
 *
 * `items` comes from `buildForecast`, already sorted by date, and may contain
 * recurring occurrences and future-dated one-off transactions. Nothing is
 * summed: amounts are positive minor units and the type decides the sign shown.
 */
const props = defineProps<{
  items: UpcomingItem[]
  currency: string
  asOf: string
}>()

/** Keep the card scannable; the remainder collapses into a count line. */
const VISIBLE_LIMIT = 25

const TYPE_LABELS: Record<UpcomingItem['type'], string> = {
  expense: 'Expense',
  income: 'Income',
  transfer: 'Transfer',
}

function startOfWeek(value: Dayjs): Dayjs {
  // Monday-first week without pulling in the dayjs isoWeek plugin.
  const offset = (value.day() + 6) % 7
  return value.startOf('day').subtract(offset, 'day')
}

const asOfDay = computed(() => {
  const parsed = dayjs(props.asOf)
  return parsed.isValid() ? parsed : dayjs()
})

const visibleItems = computed(() => props.items.slice(0, VISIBLE_LIMIT))
const hiddenCount = computed(() => Math.max(0, props.items.length - VISIBLE_LIMIT))

interface WeekGroup {
  key: string
  label: string
  items: UpcomingItem[]
}

function weekLabel(key: string, currentWeek: string, nextWeek: string): string {
  if (key === currentWeek) return 'This week'
  if (key === nextWeek) return 'Next week'
  return `Week of ${dayjs(key).format('D MMM')}`
}

const groups = computed<WeekGroup[]>(() => {
  const currentWeek = startOfWeek(asOfDay.value).format('YYYY-MM-DD')
  const nextWeek = startOfWeek(asOfDay.value).add(1, 'week').format('YYYY-MM-DD')
  const buckets = new Map<string, UpcomingItem[]>()

  for (const item of visibleItems.value) {
    const key = startOfWeek(dayjs(item.date)).format('YYYY-MM-DD')
    const bucket = buckets.get(key)
    if (bucket) bucket.push(item)
    else buckets.set(key, [item])
  }

  return [...buckets.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, items]) => ({
      key,
      label: weekLabel(key, currentWeek, nextWeek),
      items,
    }))
})

function isOverdue(item: UpcomingItem): boolean {
  return item.date < props.asOf
}

function description(item: UpcomingItem): string {
  return item.description || TYPE_LABELS[item.type]
}

function dateLabel(item: UpcomingItem): string {
  return dayjs(item.date).format('ddd D MMM')
}

function amountLabel(item: UpcomingItem): string {
  const formatted = formatMinorUnits(item.amount, props.currency)
  if (item.type === 'income') return `+${formatted}`
  if (item.type === 'expense') return `−${formatted}`
  return `→ ${formatted}`
}
</script>

<template>
  <section class="upcoming" aria-labelledby="upcoming-heading">
    <header class="upcoming-header">
      <div class="upcoming-heading">
        <h2 id="upcoming-heading" class="upcoming-title">Upcoming</h2>
        <p class="upcoming-subtitle">Bills, income and transfers in this horizon.</p>
      </div>
      <span v-if="items.length > 0" class="upcoming-count">{{ items.length }}</span>
    </header>

    <div v-if="items.length === 0" class="upcoming-empty">
      <iconify-icon icon="mdi:calendar-check" width="28" height="28" aria-hidden="true"></iconify-icon>
      <p>Nothing scheduled in this horizon.</p>
    </div>

    <div v-else class="upcoming-weeks">
      <section v-for="group in groups" :key="group.key" class="upcoming-week" :aria-label="group.label">
        <h3 class="upcoming-week-label">{{ group.label }}</h3>
        <ul class="upcoming-list">
          <li
            v-for="(item, index) in group.items"
            :key="`${item.source}-${item.ruleId}-${item.date}-${index}`"
            class="upcoming-row"
            :class="{ 'is-overdue': isOverdue(item) }"
          >
            <span class="upcoming-icon" :class="`is-${item.type}`" aria-hidden="true">
              <iconify-icon
                :icon="isOverdue(item) ? 'mdi:calendar-alert' : 'mdi:calendar-check'"
                width="20"
                height="20"
              ></iconify-icon>
            </span>

            <div class="upcoming-main">
              <p class="upcoming-desc">{{ description(item) }}</p>
              <p class="upcoming-meta">
                {{ dateLabel(item) }} · {{ TYPE_LABELS[item.type] }}
                <span v-if="isOverdue(item)" class="upcoming-badge">Overdue</span>
              </p>
            </div>

            <span class="upcoming-amount" :class="`is-${item.type}`">{{ amountLabel(item) }}</span>
          </li>
        </ul>
      </section>

      <p v-if="hiddenCount > 0" class="upcoming-more">
        +{{ hiddenCount }} more scheduled {{ hiddenCount === 1 ? 'item' : 'items' }}
      </p>
    </div>
  </section>
</template>

<style scoped>
.upcoming {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1.25rem;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.875rem;
  background: var(--color-surface-card);
  min-width: 0;
}

.upcoming-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem;
}

.upcoming-heading {
  min-width: 0;
}

.upcoming-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--color-typo-heading);
}

.upcoming-subtitle {
  margin: 0.125rem 0 0;
  font-size: 0.75rem;
  color: var(--color-typo-muted);
}

.upcoming-count {
  padding: 0.0625rem 0.5rem;
  border-radius: 999px;
  background: var(--color-surface-card-2);
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--color-typo-muted);
}

.upcoming-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  padding: 1.5rem 0.5rem;
  text-align: center;
  color: var(--color-typo-muted);
}

.upcoming-empty p {
  margin: 0;
  font-size: 0.875rem;
}

.upcoming-weeks {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
}

.upcoming-week {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  min-width: 0;
}

.upcoming-week-label {
  margin: 0;
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-typo-muted);
}

.upcoming-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--color-surface-divider);
  border-radius: 0.625rem;
  overflow: hidden;
}

.upcoming-row {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  padding: 0.625rem 0.75rem;
  min-width: 0;
}

.upcoming-row + .upcoming-row {
  border-top: 1px solid var(--color-surface-divider);
}

.upcoming-row.is-overdue {
  background: color-mix(
    in srgb,
    var(--color-status-error) 8%,
    var(--color-surface-card)
  );
}

.upcoming-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 32px;
  height: 32px;
  border-radius: 0.5rem;
  background: var(--color-surface-card-2);
  color: var(--color-typo-muted);
}

.upcoming-icon.is-income {
  color: var(--color-status-success);
}

.upcoming-icon.is-transfer {
  color: var(--color-typo-link);
}

.is-overdue .upcoming-icon {
  color: var(--color-status-error);
}

.upcoming-main {
  flex: 1 1 auto;
  min-width: 0;
}

.upcoming-desc {
  margin: 0;
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.upcoming-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem;
  margin: 0.0625rem 0 0;
  font-size: 0.75rem;
  color: var(--color-typo-muted);
}

.upcoming-badge {
  padding: 0.0625rem 0.375rem;
  border-radius: 999px;
  background: color-mix(
    in srgb,
    var(--color-status-error) 16%,
    var(--color-surface-card)
  );
  font-size: 0.625rem;
  font-weight: 700;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--color-status-error);
}

.upcoming-amount {
  flex: 0 0 auto;
  font-size: 0.875rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: var(--color-typo-heading);
  overflow-wrap: anywhere;
}

.upcoming-amount.is-income {
  color: var(--color-status-success);
}

.upcoming-amount.is-transfer {
  color: var(--color-typo-link);
}

.upcoming-more {
  margin: 0;
  font-size: 0.75rem;
  color: var(--color-typo-muted);
}

@media (max-width: 359px) {
  .upcoming-row {
    flex-wrap: wrap;
  }

  .upcoming-amount {
    margin-left: calc(32px + 0.625rem);
  }
}
</style>
