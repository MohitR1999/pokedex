---
status: approved
---
# Implementation Plan: CI/CD Pipeline

## Diff Budget & Constraints
- **Allowed Target Files (`spec.md` `## Target Files`):** `vite.config.ts`, `.github/workflows/ci-cd.yml`, `tests/ci-cd.test.ts`, `tests/adversarial/ci-cd.adversarial.test.ts` (`4` files total).
- **Minimal-Diff Budget:** Keep total diff across all milestones `<= 250` lines (target ~1 line in `vite.config.ts`, ~55 lines in `.github/workflows/ci-cd.yml`, ~85 lines in `tests/ci-cd.test.ts`, ~80 lines in `tests/adversarial/ci-cd.adversarial.test.ts`).
- **TypeScript & Vitest Environment Notes:**
  - `tsconfig.app.json` includes `tests` with `"types": ["vite/client"]` (no `@types/node` or `process`/`node:fs` in app tsconfig) and `package.json` has no YAML parser package. Read `.github/workflows/ci-cd.yml` and `vite.config.ts` via Vite `?raw` imports and assert structure with compact regex/line helpers.
  - `vitest.config.ts` defaults to `environment: 'jsdom'`. Add `// @vitest-environment node` at the top of `tests/ci-cd.test.ts` so Vite's programmatic `build({ logLevel: 'silent', build: { write: false } })` runs in Node and passes even before `npm run build` creates `dist/`.

---

## Milestone 1: Vite `/pokedex/` Base Path & In-Memory Build Verification
- **Target Files (2):** `tests/ci-cd.test.ts`, `vite.config.ts`
- **Covers:** `FR-5` (`base: '/pokedex/'` and `/pokedex/` built HTML paths)

1. **Red:**
   - Create `tests/ci-cd.test.ts` with `// @vitest-environment node` at line 1.
   - Import `build` from `'vite'` and `viteConfig` from `'../vite.config'`.
   - Write failing tests asserting:
     - `viteConfig.base` equals `'/pokedex/'` while preserving `devtools.apply === 'serve'` and React plugin configuration.
     - `await build({ logLevel: 'silent', build: { write: false } })` emits an `index.html` asset whose HTML contains `href="/pokedex/favicon.svg"` and `/pokedex/assets/` references (verifying compiled output without assuming `dist/` exists on disk or using `node:fs`/`process`).
   - Run `npx vitest run tests/ci-cd.test.ts` and confirm the tests fail.
2. **Green:**
   - Edit `vite.config.ts` to add `base: '/pokedex/',` inside `defineConfig({ ... })`, preserving existing `devtools` and `plugins: [react()]`.
3. **Refactor:**
   - Extract a concise helper in `tests/ci-cd.test.ts` to locate `index.html` from the `build({ write: false })` Rollup output array.
4. **Verify:**
   - Run `npx vitest run tests/ci-cd.test.ts` and `npm run lint`; confirm both pass.

---

## Milestone 2: Unified CI/CD Workflow Triggers, Quality Gates & Pages Deployment
- **Target Files (2):** `tests/ci-cd.test.ts`, `.github/workflows/ci-cd.yml`
- **Covers:** `FR-1`, `FR-2`, `FR-3`, `FR-4`, `FR-5` (workflow job dependency & Pages actions), `FR-6`

1. **Red:**
   - Extend `tests/ci-cd.test.ts` to import `workflowRaw` from `'../.github/workflows/ci-cd.yml?raw'`.
   - Write failing contract tests asserting:
     - **Triggers (`FR-1`, `FR-4`):** `on.push.branches` includes `master`, `on.pull_request.branches` includes `master`, `on.workflow_dispatch` is configured, and no staging/preview branches or environments exist.
     - **CI Job (`FR-2`, `FR-3`, `FR-6`):** `jobs.ci` runs on `ubuntu-latest` (no matrix), sets `concurrency` group `ci-${{ github.event.pull_request.number || github.ref }}` with `cancel-in-progress: ${{ github.event_name == 'pull_request' }}`, configures `actions/setup-node` with `node-version: 22` and `cache: 'npm'`, runs `npm ci`, `npm run lint`, `npm test`, `npm run build` in exact sequential order, and conditionally runs `actions/upload-pages-artifact` (`path: dist`) only when `(github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/master'`.
     - **Deploy Job (`FR-4`, `FR-5`, `FR-6`):** `jobs.deploy` declares `needs: ci`, the same `master` `push`/`workflow_dispatch` `if:` condition, `environment` `name: github-pages` with `url: ${{ steps.deployment.outputs.page_url }}`, `concurrency` `group: github-pages` with `cancel-in-progress: false`, and ordered steps `actions/configure-pages` and `actions/deploy-pages` (`id: deployment`).
   - Run `npx vitest run tests/ci-cd.test.ts` and confirm failure (`.github/workflows/ci-cd.yml` does not exist yet).
2. **Green:**
   - Create `.github/workflows/ci-cd.yml` implementing `name: CI/CD`, the `push`/`pull_request` (`master`) and `workflow_dispatch` triggers, `jobs.ci`, and `jobs.deploy` per Sections 3.1, 3.3, and 3.4 of `spec.md` (deferring 40-char SHA pinning and explicit `permissions:` hardening to Milestone 3 so Milestone 3 begins with a genuine Red failure).
3. **Refactor:**
   - Keep `tests/ci-cd.test.ts` compact (~85 lines total) using small section-extraction / index-order helpers without duplicating assertions.
4. **Verify:**
   - Run `npx vitest run tests/ci-cd.test.ts` and `npm run lint`; confirm both pass.

---

## Milestone 3: Security Hardening, PR/Fork Isolation & Zero-PII Adversarial Tests
- **Target Files (2):** `tests/adversarial/ci-cd.adversarial.test.ts`, `.github/workflows/ci-cd.yml`
- **Covers:** Spec Section 4 (Edge Cases) & Section 5 (Zero-PII & Security Rules)

1. **Red:**
   - Create `tests/adversarial/ci-cd.adversarial.test.ts` importing `../../.github/workflows/ci-cd.yml?raw` and `../../vite.config.ts?raw` (no `node:fs` or `process`).
   - Write failing adversarial tests verifying:
     - **Least-Privilege `GITHUB_TOKEN` & OIDC:** Top-level `permissions` is strictly `contents: read`; `write-all` is absent; `jobs.ci` contains no `pages: write` or `id-token: write`; `jobs.deploy` declares `contents: read`, `pages: write`, `id-token: write`; zero `${{ secrets.* }}`, PAT, or SSH deploy key references exist.
     - **40-Char SHA Pinning:** Every `uses:` line in `.github/workflows/ci-cd.yml` matches `@[0-9a-f]{40}\s+#\s+v\d+` (rejecting mutable tags like `@v4`, `@main`, `@master`).
     - **PR Merge vs. Unmerged / Fork PR Isolation:** `pull_request_target` is absent, `pull_request` has no `types:` containing `closed`, `needs: ci` gates `deploy`, and both `upload-pages-artifact` and `deploy` require `(github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/master'`.
     - **No Shell Expression Injection:** Every `run:` step executes only fixed static npm commands (`npm ci`, `npm run lint`, `npm test`, `npm run build`) with zero `${{ ... }}` interpolations.
     - **Zero-PII & Secret Hygiene:** Target workflow and Vite config raw contents contain zero `.env*`, `.pem`/`.key`, SQLite, or PII/secret identifiers (`patient_id`, `mrn`, `ssn`, `dob`, `email`, `password`, `api_key`, `authorization`, `address`, `phone`, `first_name`, `last_name`, `full_name`, and unallowed `token`/`secret` strings excluding GitHub's `id-token` permission key).
   - Run `npx vitest run tests/adversarial/ci-cd.adversarial.test.ts` and confirm failures on unpinned action refs / missing `permissions:` blocks.
2. **Green:**
   - Harden `.github/workflows/ci-cd.yml` to add top-level `permissions: contents: read`, job-scoped `permissions` (`contents: read`, `pages: write`, `id-token: write`) on `deploy`, and exact 40-character lowercase SHA pins with version comments from `spec.md` Section 3.2 for all 5 actions (`actions/checkout`, `actions/setup-node`, `actions/upload-pages-artifact`, `actions/configure-pages`, `actions/deploy-pages`).
3. **Refactor:**
   - Consolidate regex/pattern tables in `tests/adversarial/ci-cd.adversarial.test.ts` (~80 lines total) so checks iterate cleanly without duplicated test blocks.
4. **Verify:**
   - Run `npx vitest run tests/adversarial/ci-cd.adversarial.test.ts` and `npm test`; confirm all tests pass.

---

## Final Verification Checklist
- [ ] Verify total diff stays within `spec.md` `## Target Files` and `minimal-diff` (`<= 6` files, `<= 250` lines) via `git status` and `git diff --stat`.
- [ ] Run full CI gate sequence: `npm run lint && npm test && npm run build`.
- [ ] Verify `dist/index.html` emitted by `npm run build` prefixes `/pokedex/` on favicon and asset paths.
- [ ] Run `/red-team` (`adversarial-breaker`) review against `.github/workflows/ci-cd.yml` and `vite.config.ts` before finalizing.
