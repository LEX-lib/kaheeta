import type { Page } from "@playwright/test";

type Rec = Record<string, unknown>;

export interface SplitSeed {
  /** Pre-existing expenses in the "Trip" group (id g1). */
  expenses?: Rec[];
  /** Shares for those expenses. */
  shares?: Rec[];
  /** Owner of the "Trip" group (defaults to the signed-in e2e user). */
  owner?: string;
  /** Whether the fixture group starts with simplify_debts enabled. */
  simplifyDebts?: boolean;
}

/**
 * Stateful mock of the split-feature backend. Renders one group "Trip" (id g1)
 * owned by the e2e user, with three members (You / Bob / Carol), plus any seeded
 * expenses + shares. The hook routes mutate the in-memory stores so the UI
 * re-reads reflect writes:
 *   - POST /api/kaheeta/split-expenses        → appends an expense + its shares
 *   - DELETE /api/kaheeta/split-expenses/{id} → soft-deletes (stamps deleted_at)
 *   - DELETE /api/kaheeta/groups/{id}         → removes the group
 * List reads honour the `deleted_at = ""` filter so soft-deleted rows drop out.
 *
 * Register AFTER stubPocketBase so these routes win. Returns `{ posted }` — the
 * bodies POSTed to the create hook — for write assertions.
 */
export async function mockSplitsApi(
  page: Page,
  seed: SplitSeed = {},
): Promise<{ posted: Rec[] }> {
  const posted: Rec[] = [];
  let seq = 0;
  const genId = (prefix: string): string => `${prefix}${(seq += 1)}`;

  const groups: Rec[] = [
    {
      id: "g1",
      collectionId: "kaheeta_groups",
      collectionName: "kaheeta_groups",
      name: "Trip",
      default_currency: "PHP",
      created_by: seed.owner ?? "e2e_user",
      simplify_debts: seed.simplifyDebts ?? false,
      public_id: "TRIPCODE123456",
      archived_at: "",
      created: "2026-01-01 00:00:00.000Z",
      updated: "2026-01-01 00:00:00.000Z",
    },
  ];

  const member = (id: string, user: string, name: string): Rec => ({
    id,
    collectionId: "kaheeta_group_members",
    collectionName: "kaheeta_group_members",
    group: "g1",
    user,
    expand: { user: { id: user, name, email: `${user}@example.com` } },
    created: "2026-01-01 00:00:00.000Z",
    updated: "2026-01-01 00:00:00.000Z",
  });
  const memberInfos = [
    { id: "m1", user: "e2e_user", name: "You" },
    { id: "m2", user: "u_bob", name: "Bob" },
    { id: "m3", user: "u_carol", name: "Carol" },
  ];
  const members: Rec[] = memberInfos.map((m) => member(m.id, m.user, m.name));

  // People the owner has previously shared groups with (suggested-members pool).
  const frequentPool = [
    { user: "u_dave", name: "Dave" },
    { user: "u_erin", name: "Erin" },
  ];

  const expenses: Rec[] = (seed.expenses ?? []).map((e) => ({
    collectionId: "kaheeta_split_expenses",
    collectionName: "kaheeta_split_expenses",
    deleted_at: "",
    ...e,
  }));
  const shares: Rec[] = (seed.shares ?? []).map((s) => ({
    collectionId: "kaheeta_split_shares",
    collectionName: "kaheeta_split_shares",
    ...s,
  }));

  const listBody = (items: Rec[], url = "http://localhost/"): string => {
    const params = new URL(url).searchParams;
    const page = Math.max(1, Number(params.get("page") ?? 1));
    const perPage = Math.max(1, Number(params.get("perPage") ?? 200));
    const start = (page - 1) * perPage;
    const slice = items.slice(start, start + perPage);
    return JSON.stringify({
      page,
      perPage,
      totalItems: items.length,
      totalPages: Math.max(1, Math.ceil(items.length / perPage)),
      items: slice,
    });
  };
  const json = (route: import("@playwright/test").Route, status: number, body: unknown) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

  const liveExpenses = () => expenses.filter((e) => !e.deleted_at);

  // --- Collection list reads ---
  await page.route(/\/api\/collections\/kaheeta_groups\/records(\?|$)/, (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: listBody(groups, r.request().url()),
    }),
  );
  await page.route(/\/api\/collections\/kaheeta_group_members\/records(\?|$)/, (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: listBody(members, r.request().url()),
    }),
  );
  await page.route(/\/api\/collections\/kaheeta_split_expenses\/records(\?|$)/, (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: listBody(liveExpenses(), r.request().url()),
    }),
  );
  await page.route(/\/api\/collections\/kaheeta_split_shares\/records(\?|$)/, (r) => {
    const liveIds = new Set(liveExpenses().map((e) => e.id));
    const live = shares.filter((s) => liveIds.has(s.expense));
    return r.fulfill({
      status: 200,
      contentType: "application/json",
      body: listBody(live, r.request().url()),
    });
  });

  const validateShares = async (
    body: Rec,
    route: import("@playwright/test").Route,
    effectiveSplitType: unknown,
  ): Promise<boolean> => {
    const amount = Number(body.amount);
    const rows = (body.shares as Array<{ user: string; amount: number }>) ?? [];
    const sum = rows.reduce((total, s) => total + Number(s.amount), 0);
    if (sum !== amount) {
      await json(route, 400, { message: "Shares must sum to the expense amount." });
      return false;
    }
    if (effectiveSplitType === "settlement") {
      if (rows.length !== 1) {
        await json(route, 400, { message: "A settlement must have exactly one counterparty." });
        return false;
      }
      if (rows[0]!.user === body.paid_by) {
        await json(route, 400, { message: "A settlement needs two different people." });
        return false;
      }
    }
    return true;
  };

  // --- Create hook (append expense + shares) ---
  await page.route("**/api/kaheeta/split-expenses", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = JSON.parse(route.request().postData() ?? "{}") as Rec;
    if (!(await validateShares(body, route, body.split_type))) return;
    posted.push(body);
    const id = genId("e_");
    expenses.push({
      id,
      collectionId: "kaheeta_split_expenses",
      collectionName: "kaheeta_split_expenses",
      group: body.group,
      paid_by: body.paid_by,
      added_by: "e2e_user",
      name: body.name,
      amount: body.amount,
      currency: body.currency,
      split_type: body.split_type,
      expense_date: body.expense_date,
      notes: body.notes ?? "",
      payment_mode: body.payment_mode ?? "",
      receipt: body.receipt ?? "",
      deleted_at: "",
      created: "2026-06-30 00:00:00.000Z",
      updated: "2026-06-30 00:00:00.000Z",
    });
    for (const s of (body.shares as Array<{ user: string; amount: number }>) ?? []) {
      shares.push({
        id: genId("sh_"),
        collectionId: "kaheeta_split_shares",
        collectionName: "kaheeta_split_shares",
        expense: id,
        user: s.user,
        amount: s.amount,
      });
    }
    return json(route, 200, { id, name: body.name, amount: body.amount });
  });

  // --- Edit (PATCH) / soft-delete (DELETE) expense hook ---
  await page.route(/\/api\/kaheeta\/split-expenses\/[^/?]+/, async (route) => {
    const method = route.request().method();
    const id = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    const ex = expenses.find((e) => e.id === id);

    if (method === "DELETE") {
      if (ex) ex.deleted_at = "2026-06-30 00:00:00.000Z";
      return json(route, 200, { ok: true });
    }
    if (method === "PATCH") {
      const body = JSON.parse(route.request().postData() ?? "{}") as Rec;
      if (!ex) return json(route, 404, { message: "Expense not found." });

      // The e2e user is always a member of the fixture group, so the hook's
      // membership gate is always satisfied here; server-side authz coverage
      // lives in the manual test plan (live PocketBase).
      const storedType = ex.split_type;
      const effectiveType =
        storedType === "settlement" ? "settlement" : (body.split_type ?? storedType);
      if (!(await validateShares(body, route, effectiveType))) return;

      // A stored settlement stays a settlement, even if the body omits it.
      ex.name = body.name ?? ex.name;
      ex.amount = body.amount ?? ex.amount;
      ex.currency = body.currency ?? ex.currency ?? "PHP";
      ex.split_type = effectiveType;
      ex.expense_date = body.expense_date ?? ex.expense_date;
      ex.paid_by = body.paid_by ?? ex.paid_by;
      ex.notes = body.notes ?? "";
      ex.payment_mode = body.payment_mode ?? "";
      if (body.remove_receipt) ex.receipt = "";
      // Replace shares for this expense.
      for (let i = shares.length - 1; i >= 0; i--) {
        if (shares[i]!.expense === id) shares.splice(i, 1);
      }
      for (const s of (body.shares as Array<{ user: string; amount: number }>) ?? []) {
        shares.push({
          id: genId("sh_"),
          collectionId: "kaheeta_split_shares",
          collectionName: "kaheeta_split_shares",
          expense: id,
          user: s.user,
          amount: s.amount,
        });
      }
      return json(route, 200, { id, name: ex.name, amount: ex.amount });
    }
    return route.fallback();
  });

  // --- Suggested members (owner's frequent contacts) ---
  await page.route(/\/api\/kaheeta\/groups\/[^/?]+\/suggested-members(\?|$)/, (route) => {
    const current = new Set(memberInfos.map((m) => m.user));
    const contacts = frequentPool
      .filter((c) => !current.has(c.user))
      .map((c) => ({
        user: c.user,
        name: c.name,
        email: `${c.user}@example.com`,
        avatar: "",
        shared_groups: 2,
      }));
    return json(route, 200, { contacts });
  });

  // --- Group members hook: GET resolves names; POST adds by email or user id ---
  await page.route(/\/api\/kaheeta\/groups\/[^/?]+\/members(\?|$)/, async (route) => {
    const method = route.request().method();
    if (method === "POST") {
      const body = JSON.parse(route.request().postData() ?? "{}") as Rec;
      const userId = typeof body.user === "string" ? body.user : "";
      const email = typeof body.email === "string" ? body.email.toLowerCase() : "";
      const already = memberInfos.some(
        (m) => (userId && m.user === userId) || (email && `${m.user}@example.com` === email),
      );
      if (!already) {
        const user = userId || (email ? (email.split("@")[0] ?? email) : genId("u_"));
        const known = frequentPool.find((c) => c.user === user);
        const info = { id: genId("m_"), user, name: known?.name ?? user.replace(/^u_/, "") };
        memberInfos.push(info);
        members.push(member(info.id, info.user, info.name));
      }
      return json(route, 200, { ok: true });
    }
    if (method !== "GET") return route.fallback();
    const body = memberInfos.map((m) => ({
      id: m.id,
      user: m.user,
      name: m.name,
      email: `${m.user}@example.com`,
      avatar: "",
    }));
    return json(route, 200, { members: body });
  });

  // --- Group single-id ops (delete / archive) ---
  await page.route(/\/api\/kaheeta\/groups\/[^/?]+(\?|$)/, async (route) => {
    const method = route.request().method();
    const id = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    if (method === "DELETE") {
      const idx = groups.findIndex((g) => g.id === id);
      if (idx !== -1) groups.splice(idx, 1);
      return json(route, 200, { ok: true });
    }
    if (method === "PATCH") {
      const body = JSON.parse(route.request().postData() ?? "{}") as Rec;
      const group = groups.find((g) => g.id === id);
      if (group) {
        if (typeof body.simplify_debts === "boolean") {
          group.simplify_debts = body.simplify_debts;
        }
        if (typeof body.name === "string") group.name = body.name;
        if (body.archived === true) group.archived_at = "2026-06-30 00:00:00.000Z";
        if (body.archived === false) group.archived_at = "";
      }
      return json(route, 200, { ok: true });
    }
    return route.fallback();
  });

  return { posted };
}
