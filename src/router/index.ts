import { createRouter, createWebHistory } from "vue-router";
import { useAuthStore } from "@/stores/auth";
import { pb, syncAuthFromCookie } from "@/lib/pocketbase";

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  scrollBehavior: () => ({ top: 0 }),
  routes: [
    {
      path: "/",
      name: "landing",
      component: () => import("@/components/landing/LandingPage.vue"),
    },
    {
      path: "/wallet",
      component: () => import("@/components/wallet/WalletLayout.vue"),
      meta: { requiresAuth: true },
      children: [
        {
          path: "",
          name: "wallet",
          component: () => import("@/components/wallet/OverviewView.vue"),
          meta: { skeleton: "overview" },
        },
        {
          path: "accounts",
          name: "wallet-accounts",
          component: () => import("@/components/finance/AccountsView.vue"),
          meta: { skeleton: "accounts" },
        },
        {
          path: "transactions",
          name: "wallet-transactions",
          component: () => import("@/components/finance/TransactionsView.vue"),
          meta: { skeleton: "expense-row" },
        },
        {
          path: "expenses",
          redirect: { name: "wallet-transactions" },
        },
        {
          path: "budgets",
          name: "wallet-budgets",
          component: () => import("@/components/finance/BudgetsView.vue"),
          meta: { skeleton: "overview" },
        },
        {
          path: "forecast",
          name: "wallet-forecast",
          component: () => import("@/components/finance/ForecastView.vue"),
          meta: { skeleton: "overview" },
        },
        {
          path: "insights",
          name: "wallet-insights",
          component: () => import("@/components/finance/InsightsView.vue"),
          meta: { skeleton: "overview" },
        },
        {
          path: "vaccinations",
          name: "wallet-vaccinations",
          component: () => import("@/components/wallecx/VaccinationsTab.vue"),
          meta: { skeleton: "vaccination-card" },
        },
        {
          path: "memberships",
          name: "wallet-memberships",
          component: () => import("@/components/wallecx/MembershipsTab.vue"),
          meta: { skeleton: "membership-card" },
        },
        {
          path: "checklists",
          name: "wallet-checklists",
          component: () => import("@/components/wallecx/ChecklistsTab.vue"),
          meta: { skeleton: "checklist" },
        },
        {
          path: "notes",
          name: "wallet-notes",
          component: () => import("@/components/wallecx/NotesTab.vue"),
          meta: { skeleton: "note-row" },
        },
        {
          path: "groups",
          name: "wallet-groups",
          component: () => import("@/components/wallecx/GroupsTab.vue"),
          meta: { skeleton: "membership-card" },
        },
        {
          path: ":pathMatch(.*)*",
          redirect: { name: "wallet" },
        },
      ],
    },
    {
      path: "/login",
      name: "login",
      component: () => import("@/components/Login.vue"),
    },
    {
      path: "/:pathMatch(.*)*",
      redirect: "/",
    },
  ],
});

router.beforeEach((to) => {
  // Re-sync from the shared cookie before every guard check so in-SPA
  // navigation picks up a logout or login from the sibling app.
  syncAuthFromCookie();

  // Token expiry is passive — no event fires when the JWT lapses. Clear a stale
  // session on navigation so the auth store (and navbar) reflect reality.
  if (!pb.authStore.isValid && pb.authStore.record) {
    pb.authStore.clear();
  }

  const auth = useAuthStore();
  if (to.meta?.requiresAuth && !auth.isLoggedIn) {
    return { name: "login", query: { redirect: to.fullPath } };
  }
});

export default router;
