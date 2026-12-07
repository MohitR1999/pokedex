---
status: approved
---
# Technical Spec: CI/CD Pipeline

## 1. Overview & Architecture

This specification defines the automated Continuous Integration (CI) and Continuous Deployment (CD) pipeline for `MohitR1999/pokedex`, a static Vite + React + TypeScript single-page application (SPA) hosted on GitHub Pages under the `/pokedex/` subpath with primary branch `master`.

```text
pull_request (master: opened/sync/reopened) ──▶ [ci: lint -> test -> build] ──▶ (stops; no artifact, no deploy)
closed-unmerged PR ──────────────────────────▶ (no push to master; no artifact, no deploy)

push / PR merge (master: merge, squash, rebase) ──▶ [ci: lint -> test -> build -> upload-pages-artifact]
workflow_dispatch (master)                              │
                                                        ▼ (needs: ci)
                                                [deploy: configure-pages -> deploy-pages] ──▶ github-pages (/pokedex/)
```

A single unified workflow (`.github/workflows/ci-cd.yml`) ensures `deploy` strictly depends on `ci` (`needs: ci`) so CD never runs unless every CI gate succeeds. Direct pushes to `master` and PR merges into `master` (merge commit, squash merge, or rebase merge) all emit GitHub's `push` event on `refs/heads/master`, triggering `ci`, conditional `dist/` upload, and `deploy`. Unmerged `pull_request` events (`opened`, `synchronize`, `reopened`, etc.) and closed-unmerged PRs never emit a `master` `push` event and cannot satisfy the `upload-pages-artifact` or `deploy` `if:` guards. Building once in `ci` and uploading `dist/` conditionally on `refs/heads/master` avoids duplicating `npm ci` + `npm run build` in `deploy` while keeping `ci` restricted to `permissions: contents: read`.

---

## Target Files

Explicit allowlist of every file to create or modify (no wildcards; compliant with `minimal-diff` limits of `<= 6` files and `<= 250` lines total):

- `vite.config.ts` — Configure `base: '/pokedex/'` for GitHub Pages project subpath hosting.
- `.github/workflows/ci-cd.yml` — Unified least-privilege, SHA-pinned GitHub Actions CI + CD workflow.
- `tests/ci-cd.test.ts` — Unit/contract tests for Vite `base`, built `index.html` `/pokedex/` paths, and workflow contract.
- `tests/adversarial/ci-cd.adversarial.test.ts` — Adversarial security and logic tests for permissions, fork/branch isolation, SHA pinning, and zero-PII/secret hygiene.

*Note: `tsconfig.app.json` already specifies `"include": ["src", "tests"]` and requires no modification.*

---

## 2. Vite Configuration Contract (`vite.config.ts`)

`vite.config.ts` MUST export a `defineConfig` object setting `base: '/pokedex/'` while preserving existing `devtools` (`apply: 'serve'`) and `plugins: [react()]` configuration:

```ts
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  base: '/pokedex/',
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: 'serve',
  },
  plugins: [react()],
})
```

### Build Output Contract
- Running `npm run build` (`tsc -b && vite build`) MUST emit `dist/index.html` where all root-relative asset and icon references (e.g., `/favicon.svg` and bundled JS/CSS under `assets/`) are prefixed with `/pokedex/` (i.e. `/pokedex/favicon.svg`, `/pokedex/assets/...`).
- Tests verifying the compiled output MUST remain executable in CI when `npm test` runs before `npm run build` (e.g., by invoking Vite's programmatic `build({ logLevel: 'silent', build: { write: false } })` in-memory rather than assuming `dist/` already exists on disk).

---

## 3. GitHub Actions Workflow Contract (`.github/workflows/ci-cd.yml`)

### 3.1 Triggers & Top-Level Permissions

```yaml
name: CI/CD

on:
  push:
    branches:
      - master
  pull_request:
    branches:
      - master
  workflow_dispatch: {}

permissions:
  contents: read
```

- `on.push.branches: [master]` handles both direct pushes to `master` and PR merges into `master` (merge commit, squash, and rebase merges all emit a `push` event on `refs/heads/master`).
- `on.pull_request.branches: [master]` uses GitHub's default activity types (`opened`, `synchronize`, `reopened`), so closing a PR without merging does not emit a `push` event and does not trigger deployment.
- `pull_request_target` MUST NOT be configured.
- No staging, preview, or non-`master` branches are targeted.

### 3.2 Action SHA Pinning Table

Every `uses:` reference in `.github/workflows/ci-cd.yml` MUST use a full 40-character hexadecimal commit SHA with an inline version comment:

| Action | Pinned Reference |
| :--- | :--- |
| `actions/checkout` | `actions/checkout@11bd71901bbe5b16b104a163b2580a8efa3f9b1f # v4.2.2` |
| `actions/setup-node` | `actions/setup-node@1e60f620b9541d16bece96c5465dc8ee9832be0b # v4.0.3` |
| `actions/configure-pages` | `actions/configure-pages@983d773669b0ae728b81ab4795650728221c0b87 # v5.0.0` |
| `actions/upload-pages-artifact` | `actions/upload-pages-artifact@56afc609e7423261a8393e593fc392109d9b45b2 # v3.0.1` |
| `actions/deploy-pages` | `actions/deploy-pages@d6db90435ac5326f990618290f3c024f9e6146cb # v4.0.5` |

### 3.3 Job `ci`

- **Runner:** `ubuntu-latest`
- **Permissions:** Inherits top-level `contents: read` (no job-level escalation).
- **Concurrency:**
  - `group: ci-${{ github.event.pull_request.number || github.ref }}`
  - `cancel-in-progress: ${{ github.event_name == 'pull_request' }}`
  - Cancels superseded runs on `pull_request`; preserves queued/completed runs on `master`.
- **Ordered Steps:**
  1. Checkout repository (`actions/checkout@11bd71901bbe5b16b104a163b2580a8efa3f9b1f # v4.2.2`)
  2. Setup Node.js `22` with `cache: 'npm'` (`actions/setup-node@1e60f620b9541d16bece96c5465dc8ee9832be0b # v4.0.3`)
  3. Install dependencies: `run: npm ci`
  4. Lint gate: `run: npm run lint`
  5. Test gate: `run: npm test`
  6. Production build gate: `run: npm run build`
  7. Upload Pages artifact (`actions/upload-pages-artifact@56afc609e7423261a8393e593fc392109d9b45b2 # v3.0.1`) with:
     - `if: (github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/master'`
     - `with: { path: 'dist' }`

### 3.4 Job `deploy`

- **Dependency & Gate Condition:**
  - `needs: ci`
  - `if: (github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/master'`
  - Ensures `deploy` executes for direct pushes and PR merges to `master` (merge commit, squash, or rebase via `push` on `refs/heads/master`) and `workflow_dispatch` on `master`, while blocking all `pull_request` events (unmerged `opened`/`synchronize`/`reopened` or closed-unmerged PRs).
- **Runner:** `ubuntu-latest`
- **Permissions (Job-Scoped OIDC):**
  - `contents: read`
  - `pages: write`
  - `id-token: write`
- **Environment:**
  - `name: github-pages`
  - `url: ${{ steps.deployment.outputs.page_url }}`
- **Concurrency:**
  - `group: github-pages`
  - `cancel-in-progress: false` (queues concurrent `master` deployments rather than aborting an active deployment).
- **Ordered Steps:**
  1. Configure Pages (`actions/configure-pages@983d773669b0ae728b81ab4795650728221c0b87 # v5.0.0`)
  2. Deploy to GitHub Pages (`id: deployment`, `actions/deploy-pages@d6db90435ac5326f990618290f3c024f9e6146cb # v4.0.5`)

---

## 4. Edge Cases & Failure Modes

| Scenario | Expected Behaviour |
| :--- | :--- |
| **CI Gate Failure (`npm ci` / `lint` / `test` / `build`)** | Step exits non-zero; `upload-pages-artifact` does not run and `deploy` is skipped due to `needs: ci`. |
| **Rapid Successive `master` Pushes** | `ci` runs without cancelling prior `master` runs; `deploy` queues under `concurrency.group: github-pages` with `cancel-in-progress: false`. |
| **Superseded PR Commits** | `ci` concurrency group `ci-${{ github.event.pull_request.number || github.ref }}` cancels stale in-progress PR runs (`cancel-in-progress: true`). |
| **PR Merge vs. Unmerged / Closed-Unmerged PR Events** | PR merges into `master` (merge commit, squash, or rebase) emit `push` on `refs/heads/master`, running `ci` -> `upload-pages-artifact` -> `deploy`. Unmerged `pull_request` events (`opened`, `synchronize`, `reopened`, etc.) and closed-unmerged PRs never satisfy `(github.event_name == 'push' \|\| github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/master'` and MUST NOT upload or deploy. |
| **Fork Pull Requests** | Trigger only `ci` with `contents: read`; `upload-pages-artifact` and `deploy` conditions evaluate false, preventing Pages/OIDC privilege exposure. |
| **Manual `workflow_dispatch` on Non-`master` Branch** | `github.ref == 'refs/heads/master'` evaluates false; artifact upload and `deploy` do not execute. |
| **Rollback (`git revert` on `master`)** | Pushing revert commit triggers full `ci` -> `deploy` pipeline and publishes the reverted build to `github-pages`. |

---

## 5. Zero-PII & Security Rules

1. **Least-Privilege `GITHUB_TOKEN`:** Top-level workflow permissions MUST be `contents: read`. Elevated permissions (`pages: write`, `id-token: write`) MUST appear strictly inside the `deploy` job. Never use `write-all`.
2. **OIDC-Only Deployment:** Deployment MUST authenticate via GitHub OIDC (`id-token: write`). Personal access tokens (PATs), SSH deploy keys, and `${{ secrets.* }}` references MUST NOT be used.
3. **SHA Pinning:** Every `uses:` action reference MUST be pinned to a full 40-character lowercase hexadecimal commit SHA with a version comment. Mutable tags (`@v4`, `@main`, `@master`) are forbidden.
4. **No Expression Injection in Shell Steps:** All `run:` steps MUST execute fixed static npm commands (`npm ci`, `npm run lint`, `npm test`, `npm run build`) with zero `${{ github.event.* }}` interpolations.
5. **Zero-PII & Artifact Hygiene:** No target file (`vite.config.ts`, `.github/workflows/ci-cd.yml`, tests) may read, reference, log, or bundle `.env*`, private keys (`.pem`, `.key`), SQLite files, or PII/sensitive identifiers (`patient_id`, `mrn`, `ssn`, `dob`, `email`, `token`, `password`, `secret`, `api_key`, `authorization`, `address`, `phone`, `first_name`, `last_name`, `full_name`). Note: `id-token: write` is a standard GitHub Actions permission key; test scanners should validate zero raw secret/PII values or `secrets.` references without false-flagging GitHub's `id-token` permission key.

---

## 6. Verification Matrix

| Requirement / Rule | Verification Method | Target Test / Command |
| :--- | :--- | :--- |
| **FR-1** (CI triggers on PR to `master` & push to `master`) | Parse `.github/workflows/ci-cd.yml` via `?raw` import and assert `on.push.branches` and `on.pull_request.branches` contain `master`. | `tests/ci-cd.test.ts` |
| **FR-2** (Single Node 22 LTS + `npm ci` + `cache: 'npm'`) | Assert `runs-on: ubuntu-latest`, `node-version: 22`, `cache: 'npm'`, no matrix, and `npm ci` step before quality gates. | `tests/ci-cd.test.ts` |
| **FR-3** (Ordered `lint`, `test`, `build` gates) | Assert `npm ci`, `npm run lint`, `npm test`, `npm run build` appear in exact sequential order inside `jobs.ci.steps`. | `tests/ci-cd.test.ts` |
| **FR-4** (`push`/PR merge to `master` + `workflow_dispatch`, `github-pages` env only; no unmerged PR deploy) | Assert `on.push.branches` contains `master` (covering direct pushes and PR merges), `on.workflow_dispatch` is present, `upload-pages-artifact` and `deploy` require `(github.event_name == 'push' \|\| github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/master'`, `deploy.environment.name === 'github-pages'`, and no staging/preview environments exist. | `tests/ci-cd.test.ts` |
| **FR-5** (`base: '/pokedex/'`, `/pokedex/` built HTML paths, `needs: ci`, Pages actions) | Assert `viteConfig.base === '/pokedex/'`, run in-memory Vite `build({ write: false })` to verify `index.html` prefixes `/pokedex/` on assets & favicon, and assert `deploy.needs: ci` + `upload-pages-artifact`/`configure-pages`/`deploy-pages`. | `tests/ci-cd.test.ts` & `npm run build` |
| **FR-6** (PR cancels superseded; `deploy` queues) | Assert `ci.concurrency` cancels only when `github.event_name == 'pull_request'` and `deploy.concurrency` uses `group: github-pages` with `cancel-in-progress: false`. | `tests/ci-cd.test.ts` |
| **Edge Cases** (PR merge vs. unmerged/closed-unmerged PRs, fork PR isolation, non-`master` dispatch guard, gate failure block) | Probe workflow YAML to confirm `on.push.branches` includes `master` (merge commit/squash/rebase), absence of `pull_request_target` and `pull_request.types` with `closed`, presence of `needs: ci`, and strict `refs/heads/master` + `push`/`workflow_dispatch` guards so `pull_request` and closed-unmerged PRs can never trigger `upload-pages-artifact` or `deploy`. | `tests/adversarial/ci-cd.adversarial.test.ts` |
| **Security & Zero-PII** (Least privilege, OIDC, 40-char SHA pinning, no `secrets.`/injection/PII) | Assert top-level `contents: read`, no `write-all` or `pages: write` in `ci`, every `uses:` matches `@[0-9a-f]{40}\s+#\s+v\d+`, zero `${{ ... }}` in `run:` blocks, zero `${{ secrets.* }}`, and zero PII/secret/dotenv references across target files. | `tests/adversarial/ci-cd.adversarial.test.ts` |
| **Full Project Gates** (TypeScript, ESLint, Vitest, Vite bundle) | Run complete local CI suite after implementation. | `npm run lint && npm test && npm run build` |
