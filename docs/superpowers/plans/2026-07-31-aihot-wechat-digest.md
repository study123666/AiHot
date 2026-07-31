# AI HOT 微信简报 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (\`- [ ]\`) syntax for tracking.

**Goal:** Build a Supabase Edge Function that sends five AI HOT default-selected items to one WxPusher SPT at 08:20 and 18:00 Asia/Shanghai.

**Architecture:** The Deno Edge Function retrieves AI HOT’s public v1 selected-items API, ranks the source’s existing Chinese summaries, renders Markdown, records execution state in RLS-protected tables, and calls the WxPusher SPT endpoint. A custom header secret protects the function; Supabase Cron invokes it from UTC at 00:20 and 10:00.

**Tech Stack:** Supabase CLI, Deno, TypeScript, Supabase Edge Functions, Postgres/RLS, pg_cron, pg_net, Vault, and WxPusher SPT.

---

## File structure

- \`supabase/config.toml\` — CLI-generated project configuration.
- \`supabase/migrations/{generated}_create_aihot_digest.sql\` — schema, RLS, indexes, and schedule.
- \`supabase/functions/aihot-digest/index.ts\` — authenticated request handler.
- \`supabase/functions/aihot-digest/lib/types.ts\` — domain types.
- \`supabase/functions/aihot-digest/lib/select.ts\` — pure ranking and de-duplication.
- \`supabase/functions/aihot-digest/lib/render.ts\` — pure Markdown renderer.
- \`supabase/functions/aihot-digest/lib/aihot.ts\` — conditional source client.
- \`supabase/functions/aihot-digest/lib/wxpusher.ts\` — SPT delivery client.
- \`supabase/functions/aihot-digest/lib/db.ts\` — service-role persistence adapter.
- \`supabase/functions/aihot-digest/tests/*.test.ts\` — Deno tests.
- \`.env.example\` and \`README.md\` — secret-safe setup documentation.

### Task 1: Bootstrap the Supabase project

**Files:**
- Create: \`supabase/config.toml\`
- Create: \`.gitignore\`
- Create: \`.env.example\`
- Create: \`README.md\`

- [ ] **Step 1: Inspect current command support**

Run:

~~~powershell
supabase --version
supabase --help
supabase functions --help
supabase migration --help
deno --version
~~~

Expected: the Supabase CLI lists \`init\`, \`functions\`, and \`migration\`; Deno prints its version. Stop to install a missing executable rather than creating CLI configuration by hand.

- [ ] **Step 2: Generate the Supabase structure**

~~~powershell
supabase init
supabase functions new aihot-digest
New-Item -ItemType Directory -Force supabase/functions/aihot-digest/lib, supabase/functions/aihot-digest/tests | Out-Null
~~~

Expected: the CLI creates \`supabase/config.toml\` and the function template.

- [ ] **Step 3: Add secret-safe local files**

Create \`.env.example\`:

~~~dotenv
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
DIGEST_CRON_SECRET=
WXPUSHER_SPT=
~~~

Create \`.gitignore\`:

~~~gitignore
.env
.env.*
!.env.example
supabase/.temp/
~~~

- [ ] **Step 4: Verify secrets cannot be tracked**

~~~powershell
git check-ignore .env
git ls-files .env .env.local
~~~

Expected: the first command succeeds and the second has no output.

- [ ] **Step 5: Commit the bootstrap**

~~~powershell
git add supabase/config.toml supabase/functions/aihot-digest .gitignore .env.example README.md
git commit -m "chore: bootstrap Supabase digest function"
~~~

### Task 2: Implement selection and rendering with test-first development

**Files:**
- Create: \`supabase/functions/aihot-digest/lib/types.ts\`
- Create: \`supabase/functions/aihot-digest/lib/select.ts\`
- Create: \`supabase/functions/aihot-digest/lib/render.ts\`
- Create: \`supabase/functions/aihot-digest/tests/select.test.ts\`
- Create: \`supabase/functions/aihot-digest/tests/render.test.ts\`

- [ ] **Step 1: Write the failing selection test**

~~~ts
import { assertEquals } from "jsr:@std/assert";
import { selectDigestItems } from "../lib/select.ts";

const item = (id: string, score: number, selected = false) => ({
  id, title: \`标题 \${id}\`, summary: \`摘要 \${id}\`, sourceName: "AI HOT",
  canonicalUrl: \`https://aihot.virxact.com/items/\${id}\`, originalUrl: null,
  publishedAt: "2026-07-31T00:00:00.000Z", editorScore: score,
  editorSelected: selected, tags: [],
});

Deno.test("editor picks sort first, then score, then only five remain", () => {
  const output = selectDigestItems([
    item("low", 99), item("picked", 10, true), item("high", 90),
    item("two", 80), item("three", 70), item("four", 60),
  ], 5);
  assertEquals(output.map((entry) => entry.id), ["picked", "low", "high", "two", "three"]);
});
~~~

- [ ] **Step 2: Verify the test is red**

~~~powershell
deno test --no-check supabase/functions/aihot-digest/tests/select.test.ts
~~~

Expected: module-resolution failure for \`../lib/select.ts\`.

- [ ] **Step 3: Add the minimum domain model and selector**

~~~ts
// lib/types.ts
export type DigestItem = {
  id: string; title: string; summary: string; sourceName: string;
  canonicalUrl: string; originalUrl: string | null; publishedAt: string;
  editorScore: number; editorSelected: boolean; tags: string[];
};

// lib/select.ts
import type { DigestItem } from "./types.ts";

export const selectDigestItems = (items: DigestItem[], limit: number): DigestItem[] => {
  const unique = new Map<string, DigestItem>();
  for (const item of items) {
    if (item.id && item.title.trim() && item.canonicalUrl) {
      const previous = unique.get(item.id);
      if (!previous || item.editorScore > previous.editorScore) unique.set(item.id, item);
    }
  }
  return [...unique.values()]
    .sort((a, b) => Number(b.editorSelected) - Number(a.editorSelected) ||
      b.editorScore - a.editorScore || b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, Math.max(1, Math.min(limit, 20)));
};
~~~

- [ ] **Step 4: Write, run, and satisfy the renderer test**

Create `render.test.ts` before adding `render.ts`:

~~~ts
import { assertStringIncludes } from "jsr:@std/assert";
import { renderDigest } from "../lib/render.ts";

Deno.test("renderDigest preserves source attribution and both links", () => {
  const message = renderDigest([{ id: "one", title: "模型发布", summary: "中文摘要", sourceName: "官方 RSS", canonicalUrl: "https://aihot.virxact.com/items/one", originalUrl: "https://example.com/one", publishedAt: "2026-07-31T00:00:00.000Z", editorScore: 80, editorSelected: true, tags: [] }], new Date("2026-07-31T00:20:00.000Z"));
  assertStringIncludes(message, "1. 模型发布");
  assertStringIncludes(message, "中文摘要");
  assertStringIncludes(message, "官方 RSS");
  assertStringIncludes(message, "https://aihot.virxact.com/items/one");
  assertStringIncludes(message, "https://example.com/one");
});
~~~

The test must prove that a rendered item contains its numbered title, summary, AI HOT reading link, original link when present, and source attribution. Implement \`renderDigest(items, generatedAt)\` with no network or database dependency. Run:

~~~powershell
deno test --no-check supabase/functions/aihot-digest/tests/select.test.ts
deno test --no-check supabase/functions/aihot-digest/tests/render.test.ts
~~~

Expected: each test passes, including a case where fewer than five items are supplied.

- [ ] **Step 5: Commit the pure logic**

~~~powershell
git add supabase/functions/aihot-digest/lib/types.ts supabase/functions/aihot-digest/lib/select.ts supabase/functions/aihot-digest/lib/render.ts supabase/functions/aihot-digest/tests
git commit -m "feat: select and render AI HOT digests"
~~~

### Task 3: Add source and WxPusher clients behind injected fetch

**Files:**
- Create: \`supabase/functions/aihot-digest/lib/aihot.ts\`
- Create: \`supabase/functions/aihot-digest/lib/wxpusher.ts\`
- Create: \`supabase/functions/aihot-digest/tests/clients.test.ts\`

- [ ] **Step 1: Write failing API-client tests**

Create `clients.test.ts` with injected fetch functions:

~~~ts
import { assertEquals, assertRejects } from "jsr:@std/assert";
import { fetchAiHotItems } from "../lib/aihot.ts";
import { sendWxPusher } from "../lib/wxpusher.ts";

Deno.test("fetchAiHotItems returns not_modified for 304", async () => {
  const result = await fetchAiHotItems(async () => new Response(null, { status: 304, headers: { etag: "etag-2" } }), "etag-1");
  assertEquals(result, { kind: "not_modified", etag: "etag-2" });
});

Deno.test("sendWxPusher excludes SPT from rejected errors", async () => {
  await assertRejects(() => sendWxPusher(async () => Response.json({ code: 9999, msg: "rejected" }), "SPT-secret", "body", "summary"), Error, "rejected");
});
~~~

Test the following with an injected \`fetchImpl\`: a 200 AI HOT response creates normalized \`DigestItem\` values, a 304 returns \`{ kind: "not_modified" }\`, a source non-2xx throws a message without a response body, a successful WxPusher call returns its message ID, and a rejected call never places the SPT in an error.

- [ ] **Step 2: Run the failing client tests**

~~~powershell
deno test --no-check supabase/functions/aihot-digest/tests/clients.test.ts
~~~

Expected: failure resolving the two client modules.

- [ ] **Step 3: Implement the exact source contract**

\`fetchAiHotItems(fetchImpl, etag)\` must send:

~~~text
GET https://aihot.virxact.com/api/v1/items?mode=selected&window=24h&limit=20
If-None-Match: <only when a prior ETag exists>
~~~

It returns one of \`{ kind: "items", etag, items }\` or \`{ kind: "not_modified", etag }\`. It must normalize missing optional fields to safe values and preserve the source name and canonical/original URLs.

- [ ] **Step 4: Implement the exact delivery contract**

\`sendWxPusher(fetchImpl, spt, content, summary)\` must send:

~~~text
POST https://wxpusher.zjiecode.com/api/send/message/simple-push
Content-Type: application/json
~~~

with:

~~~json
{"spt":"<secret>","content":"<markdown>","summary":"AI HOT 精选简报","contentType":3}
~~~

Only a provider success response may return the provider message ID. Every failure type must be represented by a safe code and message that excludes the SPT.

- [ ] **Step 5: Verify the full client suite and commit**

~~~powershell
deno test --no-check supabase/functions/aihot-digest/tests
git add supabase/functions/aihot-digest/lib supabase/functions/aihot-digest/tests
git commit -m "feat: fetch AI HOT and deliver through WxPusher"
~~~

Expected: zero failing tests before the commit.

### Task 4: Create RLS-protected state and the Edge Function handler

**Files:**
- Create: \`supabase/migrations/{generated}_create_aihot_digest.sql\`
- Create: \`supabase/functions/aihot-digest/lib/db.ts\`
- Modify: \`supabase/functions/aihot-digest/index.ts\`
- Create: \`supabase/functions/aihot-digest/tests/handler.test.ts\`

- [ ] **Step 1: Generate the migration using the CLI**

~~~powershell
supabase migration new create_aihot_digest
~~~

Expected: one newly generated file ending in \`_create_aihot_digest.sql\`.

- [ ] **Step 2: Define the secure tables and indexes**

The migration must create these tables in \`public\` and immediately enable RLS on each, without creating \`anon\` or \`authenticated\` policies:

~~~sql
create table public.digest_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default true,
  item_limit smallint not null default 5 check (item_limit between 1 and 20),
  timezone text not null default 'Asia/Shanghai',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.digest_source_state (
  source_key text primary key,
  etag text,
  fetched_at timestamptz not null default now()
);
create table public.digest_runs (
  id bigint generated always as identity primary key,
  request_id uuid not null,
  run_kind text not null check (run_kind in ('scheduled', 'test', 'preview')),
  scheduled_for timestamptz not null,
  status text not null check (status in ('started', 'skipped', 'sent', 'failed', 'preview')),
  content_hash text,
  item_count smallint not null default 0 check (item_count between 0 and 20),
  selected_items jsonb not null default '[]'::jsonb,
  provider_message_id text,
  error_code text,
  error_detail text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
alter table public.digest_settings enable row level security;
alter table public.digest_source_state enable row level security;
alter table public.digest_runs enable row level security;
insert into public.digest_settings (singleton) values (true) on conflict (singleton) do nothing;
create index digest_runs_scheduled_for_idx on public.digest_runs (scheduled_for desc);
create unique index digest_runs_sent_once_idx
  on public.digest_runs (run_kind, scheduled_for, content_hash)
  where status = 'sent';
~~~

- [ ] **Step 3: Write failing handler tests**

Create `handler.test.ts` with an injected dependency object:

~~~ts
import { assertEquals } from "jsr:@std/assert";
import { handleDigestRequest } from "../index.ts";

Deno.test("handler rejects missing cron secret without fetching", async () => {
  let fetched = false;
  const response = await handleDigestRequest(new Request("https://example.test", { method: "POST" }), {
    cronSecret: "secret", fetchItems: async () => { fetched = true; throw new Error("unreachable"); },
  } as never);
  assertEquals(response.status, 401);
  assertEquals(fetched, false);
});
~~~

Test a missing \`x-cron-secret\` returns 401 without a source or delivery call. Test a \`preview\` request writes an audit run but never calls WxPusher. Test a scheduled request with an already-sent matching content hash returns \`{ status: "skipped" }\`.

- [ ] **Step 4: Implement the server-only adapter and handler**

\`db.ts\` must use the built-in \`SUPABASE_URL\` and \`SUPABASE_SERVICE_ROLE_KEY\` only inside the function runtime, with session persistence disabled. It reads settings and ETags; it inserts and completes runs; it uses the unique sent record to prevent duplicates.

\`index.ts\` must export \`handleDigestRequest(request, dependencies)\`. It uses timing-safe comparison for \`x-cron-secret\`, accepts only \`scheduled\`, \`test\`, and \`preview\`, derives a stable hour window for scheduled requests, and returns a JSON request ID. A \`test\` run prefixes the summary with \`【测试】\`; a 304 scheduled response is skipped; a preview never sends.

- [ ] **Step 5: Verify handler behavior, static types, and commit**

~~~powershell
deno test --no-check supabase/functions/aihot-digest/tests
deno check supabase/functions/aihot-digest/index.ts
git add supabase/migrations supabase/functions/aihot-digest
git commit -m "feat: orchestrate secure AI HOT digests"
~~~

Expected: all tests pass, \`deno check\` exits 0, and the commit contains no secret files.

### Task 5: Deploy, schedule, and test without exposing the SPT

**Files:**
- Modify: \`README.md\`
- Modify: the generated migration only if current Supabase CLI documentation requires a changed extension or schedule syntax.

- [ ] **Step 1: Document the user-run deployment commands**

The README must include:

~~~powershell
supabase login
supabase link --project-ref xtrqulgbnbtjzhbixxuq
supabase secrets set WXPUSHER_SPT="<your SPT>" DIGEST_CRON_SECRET="<random 32+ character secret>"
supabase db push
supabase functions deploy aihot-digest --no-verify-jwt
~~~

It must state that the user enters the SPT locally; it is never pasted into chat, source code, GitHub, or a workflow variable.

- [ ] **Step 2: Verify the current Cron, Vault, and pg_net SQL syntax before scheduling**

Use the project’s installed CLI help or current official Supabase documentation immediately before execution. The schedule must invoke \`https://xtrqulgbnbtjzhbixxuq.supabase.co/functions/v1/aihot-digest\` at \`20 0 * * *\` and \`00 10 * * *\`, read \`digest_cron_secret\` from Vault, and send it only as the \`x-cron-secret\` request header. Do not execute a schedule statement whose syntax has not been verified against the current project.

- [ ] **Step 3: Run the deployment checks and a single test push**

~~~powershell
deno test --no-check supabase/functions/aihot-digest/tests
deno check supabase/functions/aihot-digest/index.ts
git diff --check
~~~

Then the user invokes one authenticated \`mode=test\` request locally, confirms the message titled \`【测试】AI HOT 精选简报\` arrives in WeChat, and verifies one \`test\` record with \`status = 'sent'\` in \`public.digest_runs\`. The run record must not contain the SPT.

- [ ] **Step 4: Commit the deployment guide**

~~~powershell
git add README.md .env.example supabase
git commit -m "docs: add AI HOT digest deployment guide"
~~~
