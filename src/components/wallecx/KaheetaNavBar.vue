<script setup lang="ts">
import { computed, ref } from "vue";
import { useRoute } from "vue-router";
import { useTheme } from "@/composables/useTheme";
import { useAuthStore } from "@/stores/auth";
import { useProfileMenu } from "@/composables/useProfileMenu";
import { useWalletNav } from "@/composables/useWalletNav";
import type Menu from "primevue/menu";

// The single app-wide navbar (landing, login, wallet). `showLogin` is set false
// on the login page itself, where a "Log in" CTA would be redundant.
withDefaults(defineProps<{ showLogin?: boolean }>(), { showLogin: true });

const { theme, toggle } = useTheme();
const auth = useAuthStore();
const route = useRoute();
const { displayName, userInitials, profileMenuItems } = useProfileMenu();
const { isSidebarOpen, toggleSidebar } = useWalletNav();
const menuRef = ref<InstanceType<typeof Menu> | null>(null);

// Wallet sections get a wider navbar (matches the 1400px shell) and a
// hamburger that opens the mobile navigation drawer below the lg breakpoint.
const isWalletRoute = computed(() => route.path.startsWith("/wallet"));

const LOGIN = { name: "login", query: { redirect: "/wallet" } } as const;
</script>

<template>
  <header
    class="kaheeta-navbar"
    :style="{
      paddingTop: 'env(safe-area-inset-top)',
      paddingLeft: 'env(safe-area-inset-left)',
      paddingRight: 'env(safe-area-inset-right)',
    }"
  >
    <div class="kaheeta-navbar-inner" :class="{ 'is-wide': isWalletRoute }">
      <div class="kaheeta-navbar-left">
        <button
          v-if="isWalletRoute"
          type="button"
          class="nav-hamburger"
          aria-label="Open wallet navigation"
          aria-controls="wallet-nav-drawer"
          :aria-expanded="isSidebarOpen"
          @click="toggleSidebar"
        >
          <iconify-icon icon="mdi:menu" width="22" height="22" aria-hidden="true"></iconify-icon>
        </button>

        <RouterLink to="/" class="kaheeta-brand" aria-label="Kaheeta home">
          <img src="/kaheeta-logo.svg" alt="" width="28" height="28" />
          <span class="kaheeta-brand-name">Kaheeta</span>
        </RouterLink>
      </div>

      <div class="kaheeta-navbar-actions">
        <!-- Theme toggle is always visible in the navbar, in every auth state. -->
        <Button
          text
          rounded
          severity="secondary"
          :aria-label="
            theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
          "
          @click="toggle"
        >
          <iconify-icon
            :icon="theme === 'dark' ? 'mdi:weather-sunny' : 'mdi:weather-night'"
            width="20"
            height="20"
            aria-hidden="true"
          ></iconify-icon>
        </Button>

        <Button
          v-if="!auth.isLoggedIn && showLogin"
          as="router-link"
          :to="LOGIN"
          unstyled
          class="nav-login-btn"
          >Log in</Button
        >

        <template v-if="auth.isLoggedIn">
          <Menu ref="menuRef" :model="profileMenuItems" popup />
          <button
            class="profile-trigger"
            :aria-label="`Account menu for ${displayName}`"
            @click="menuRef?.toggle($event)"
          >
            <span class="profile-avatar">{{ userInitials }}</span>
            <span class="profile-name">{{ displayName }}</span>
            <iconify-icon
              icon="mdi:chevron-down"
              width="16"
              height="16"
              aria-hidden="true"
            ></iconify-icon>
          </button>
        </template>
      </div>
    </div>
  </header>
</template>

<style scoped>
.kaheeta-navbar {
  position: sticky;
  top: 0;
  z-index: 40;
  background: var(--color-surface-card, #ffffff);
  border-bottom: 1px solid var(--color-surface-divider, #e8ecf2);
}

.kaheeta-navbar-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  max-width: 1100px;
  margin: 0 auto;
  padding: 0.5rem 0.75rem;
}

.kaheeta-navbar-inner.is-wide {
  max-width: 1400px;
}

.kaheeta-navbar-left {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  min-width: 0;
}

/* Wallet-only, below the lg breakpoint (where the sidebar is hidden). */
.nav-hamburger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: none;
  border-radius: 0.5rem;
  background: transparent;
  color: var(--color-typo-heading, #0d1117);
  cursor: pointer;
  transition: background 0.15s ease;
}

.nav-hamburger:hover {
  background: var(--color-surface-card-2);
}

.nav-hamburger:focus-visible {
  outline: 2px solid var(--color-brand-accent);
  outline-offset: 2px;
}

@media (min-width: 1024px) {
  .nav-hamburger {
    display: none;
  }
}

.kaheeta-brand {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  text-decoration: none;
  color: var(--color-typo-heading, #0d1117);
}

.kaheeta-brand-name {
  font-weight: 700;
  font-size: 1.125rem;
}

.kaheeta-navbar-actions {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}

/* Logged-out "Log in" CTA — amber brand pill with navy text. */
.nav-login-btn {
  display: inline-flex;
  align-items: center;
  padding: 0.45rem 1.15rem;
  border: none;
  border-radius: 999px;
  background: var(--color-brand-accent);
  color: #002244; /* brand navy — invariant contrast color on amber (both themes) */
  font-weight: 600;
  font-size: 0.9rem;
  line-height: 1;
  text-decoration: none;
  cursor: pointer;
  transition:
    background 0.18s ease,
    transform 0.18s ease;
}
.nav-login-btn:hover {
  background: var(--color-brand-accent-hover);
  transform: translateY(-1px);
}

.profile-trigger {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.3rem 0.6rem 0.3rem 0.3rem;
  border: 1px solid var(--color-surface-divider, #e8ecf2);
  border-radius: 999px;
  background: transparent;
  color: var(--color-typo-heading, #0d1117);
  cursor: pointer;
  font-size: 0.875rem;
  font-weight: 500;
  transition:
    background 0.18s ease,
    border-color 0.18s ease;
}
.profile-trigger:hover {
  background: var(--color-surface-card-2);
  border-color: var(--color-brand-accent);
}

.profile-avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  /* navy bg + white text in light; flips to amber bg + navy text in dark
     (both via shared tokens) so the avatar stays legible on either surface. */
  background: var(--color-brand-primary);
  color: var(--color-surface-card);
  font-size: 0.72rem;
  font-weight: 700;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  letter-spacing: 0.02em;
}

.profile-name {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 480px) {
  .profile-name {
    display: none;
  }
}
</style>
