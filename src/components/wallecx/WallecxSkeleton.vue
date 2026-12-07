<script setup lang="ts">
import type { SkeletonVariant } from '@/types/wallecx/skeleton'

interface Props {
  variant: SkeletonVariant
  count?: number
}
const props = withDefaults(defineProps<Props>(), { count: 1 })
</script>

<template>
  <!-- vaccination-card → mirrors VaccinationsTab.vue lines 358–365 -->
  <div v-if="props.variant === 'vaccination-card'" class="grid grid-cols-1 sm:grid-cols-2 gap-4">
    <Card v-for="i in props.count" :key="i">
      <template #content>
        <Skeleton height="6rem" />
      </template>
    </Card>
  </div>

  <!-- membership-card → mirrors MembershipsTab.vue lines 256–263 -->
  <div v-else-if="props.variant === 'membership-card'" class="grid grid-cols-1 sm:grid-cols-2 gap-4">
    <Card v-for="i in props.count" :key="i">
      <template #content>
        <Skeleton height="8rem" />
      </template>
    </Card>
  </div>

  <!-- expense-row → placeholder rows for the finance TransactionList -->
  <div v-else-if="props.variant === 'expense-row'" class="flex flex-col gap-1">
    <Skeleton v-for="i in props.count" :key="i" height="3rem" class="w-full rounded" />
  </div>

  <!-- reports-chart → placeholder for the finance ReportsView chart -->
  <div v-else-if="props.variant === 'reports-chart'" class="mt-6 flex flex-col items-center gap-3">
    <Skeleton width="12rem" height="2.5rem" />
    <Skeleton width="8rem" height="3rem" />
    <Skeleton width="100%" height="220px" class="rounded" />
  </div>

  <!-- checklist → ChecklistsTab two-pane: rail of cards + detail panel -->
  <div v-else-if="props.variant === 'checklist'" class="grid grid-cols-1 md:grid-cols-[300px_1fr] gap-4">
    <div class="flex flex-col gap-2">
      <Skeleton v-for="i in props.count" :key="i" height="4.5rem" class="w-full rounded" />
    </div>
    <Skeleton height="20rem" class="w-full rounded" />
  </div>

  <!-- attachment → mirrors AttachmentPreview.vue lines 75–80 (generic "Loading…" copy) -->
  <div v-else-if="props.variant === 'attachment'" class="flex flex-col items-center py-6 gap-2">
    <Skeleton height="12rem" class="w-full" />
    <p class="text-sm" style="color: var(--color-typo-muted)">Loading…</p>
  </div>

  <!-- overview → mirrors OverviewView's stat cards + trend/activity + quick actions -->
  <div v-else-if="props.variant === 'overview'" class="overview-skeleton">
    <Skeleton width="14rem" height="2rem" />
    <div class="overview-skeleton-stats">
      <Skeleton height="7rem" class="w-full rounded-xl" />
      <Skeleton height="7rem" class="w-full rounded-xl" />
    </div>
    <div class="overview-skeleton-body">
      <Skeleton height="16rem" class="w-full rounded-xl" />
      <Skeleton height="16rem" class="w-full rounded-xl" />
    </div>
  </div>

  <!-- note-row → flat list of note card skeletons (64px height approximates title + date + snippet) -->
  <div v-else-if="props.variant === 'note-row'" class="flex flex-col gap-2">
    <Skeleton v-for="i in props.count" :key="i" height="4rem" class="w-full rounded" />
  </div>

  <!-- accounts → mirrors AccountsView's net-worth hero + account card grid -->
  <div v-else-if="props.variant === 'accounts'" class="accounts-skeleton">
    <Skeleton height="8.5rem" class="w-full rounded-xl" />
    <div class="accounts-skeleton-grid">
      <Skeleton v-for="i in props.count" :key="i" height="6rem" class="w-full rounded-xl" />
    </div>
  </div>
</template>

<style scoped>
.overview-skeleton {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  width: 100%;
}
.overview-skeleton-stats,
.overview-skeleton-body {
  display: grid;
  gap: 1rem;
  grid-template-columns: 1fr;
}
.accounts-skeleton {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  width: 100%;
}
.accounts-skeleton-grid {
  display: grid;
  gap: 1rem;
  grid-template-columns: 1fr;
}
@media (min-width: 768px) {
  .overview-skeleton-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .overview-skeleton-body {
    grid-template-columns: 2fr 1fr;
  }
  .accounts-skeleton-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
