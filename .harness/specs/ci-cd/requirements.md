---
status: approved
---
# Requirements: CI/CD Pipeline

## 1. Overview & Scope

This specification defines the automated Continuous Integration (CI) and Continuous Deployment (CD) pipeline for the `MohitR1999/pokedex` repository—a static Vite + React + TypeScript single-page application (SPA) whose primary branch is `master`.

**In scope:**
- GitHub Actions workflow(s) automating quality checks on pull requests and `master` pushes.
- Automated deployment of the compiled `dist/` bundle to GitHub Pages (`github-pages` production environment) on direct pushes to `master`, PR merges into `master` (merge commit, squash, or rebase, which trigger `push` on `refs/heads/master`), and manual `workflow_dispatch` on `master`.
- Updating `vite.config.ts` to configure `base: '/pokedex/'` so built asset URLs resolve correctly under the GitHub Pages project subpath.

**Out of scope:**
- Staging or per-PR preview deployments.
- Extra coverage thresholds or `npm audit` gates.
- Multi-version Node.js test matrices or external hosting providers (Vercel, Netlify, Cloudflare Pages).

---

## 2. Actors & Goals

| Actor | Role & Goal |
| :--- | :--- |
| **Contributor / Maintainer** | Opens PRs against `master`, pushes/merges to `master`, triggers `workflow_dispatch` if needed, and reverts bad commits via `git revert` on `master`. |
| **GitHub Actions CI/CD Runner** | Runs deterministic dependency installation, linting, unit/component tests, and production builds using least-privilege permissions and SHA-pinned actions. |
| **GitHub Pages (`github-pages` env)** | Hosts the static `dist/` SPA at the `/pokedex/` project subpath via OIDC-authenticated deployment. |

---

## 3. Functional Requirements

- **FR-1 (CI Triggers):** CI MUST trigger on `pull_request` targeting `master` and on `push` to `master`.
- **FR-2 (Runtime & Deterministic Install):** Jobs MUST run on a single Node.js `22` LTS runtime using `npm ci` (with npm cache enabled against `package-lock.json`).
- **FR-3 (CI Quality Gates):** CI MUST execute and pass the following checks in order (or fail the workflow if any fails):
  1. `npm run lint` (`eslint .`)
  2. `npm test` (`vitest run`)
  3. `npm run build` (`tsc -b && vite build`)
- **FR-4 (CD Triggers & Environment):** CD MUST trigger on direct pushes to `master`, PR merges into `master` (merge commit, squash, or rebase, all of which emit a GitHub `push` event on `refs/heads/master`), and manual `workflow_dispatch` on `master`, deploying strictly to the `github-pages` production environment (no staging or PR preview environments). Unmerged `pull_request` events (`opened`, `synchronize`, `reopened`, etc.) and closed-unmerged PRs MUST NOT trigger deployment.
- **FR-5 (GitHub Pages Subpath & Deployment):**
  - `vite.config.ts` MUST set `base: '/pokedex/'` so static assets and bundle references resolve properly on GitHub Pages.
  - CD MUST only deploy artifacts produced after CI quality gates succeed, uploading `dist/` via official GitHub Pages artifact actions and deploying to GitHub Pages.
- **FR-6 (Concurrency Control):**
  - CI runs on PRs MUST cancel superseded in-progress runs (`concurrency` group scoped to PR/ref with `cancel-in-progress: true`).
  - Production CD runs MUST queue rather than cancel in-progress deployments (`cancel-in-progress: false`).

---

## 4. Edge Cases & Failure Modes

- **Gate Failure Blocks Deployment:** If `npm ci`, `npm run lint`, `npm test`, or `npm run build` exits non-zero, the workflow MUST fail and MUST NOT upload or deploy any artifact to GitHub Pages.
- **Concurrent `master` Pushes:** Rapid successive pushes to `master` MUST queue the CD deploy job (`cancel-in-progress: false`) so an active Pages deployment finishes cleanly before the next starts.
- **Superseded PR Commits:** Pushing new commits to an open PR cancels stale in-progress CI runs for that PR (`cancel-in-progress: true`) to save runner capacity and prevent stale check statuses.
- **Rollback Strategy:** Rollbacks are executed by merging/pushing a `git revert` commit on `master`, which automatically runs the full CI gates and redeploys the reverted build to `github-pages`.
- **PR Merge vs. Unmerged PR Events:** Standard PR merges into `master` (merge commit, squash merge, or rebase merge) emit a GitHub `push` event on `refs/heads/master` and therefore run the full CI gates followed by the CD deploy job. Unmerged `pull_request` events (`opened`, `synchronize`, `reopened`, etc.) and PRs closed without merging MUST NOT trigger CD.
- **Fork Pull Requests:** PRs from forks run CI checks with read-only `GITHUB_TOKEN` permissions and MUST NOT receive Pages write/OIDC privileges or trigger CD.
- **Subpath Asset Resolution:** Building without `base: '/pokedex/'` would cause broken root-relative (`/assets/...`) requests on GitHub Pages; `vite.config.ts` configuration prevents this at build time.
- **Manual Redeploy:** `workflow_dispatch` enables maintainers to re-run a build/deploy on `master` (e.g., after a transient GitHub Pages outage).

---

## 5. Security, Permissions & Zero-PII Boundaries

- **Least-Privilege `GITHUB_TOKEN`:**
  - Workflow/CI default permissions MUST be `permissions: contents: read`.
  - Elevated permissions (`pages: write` and `id-token: write`) MUST be scoped exclusively to the CD deploy job (which runs only on `master` / `workflow_dispatch`, never on `pull_request`).
  - Authentication to GitHub Pages MUST use GitHub OIDC (`id-token: write`)—no personal access tokens (PATs) or long-lived deploy secrets.
- **Action Pinning:** All third-party and GitHub-maintained actions (`actions/checkout`, `actions/setup-node`, `actions/configure-pages`, `actions/upload-pages-artifact`, `actions/deploy-pages`, etc.) MUST be pinned to full 40-character commit SHAs with an inline version comment (e.g., `# v4.2.2`).
- **Zero Secrets / Runtime Keys:** The application makes only client-side public API requests; workflows and Vite builds MUST NOT require or inject secret environment variables or API keys into `dist/` or logs.
- **Zero-PII & Artifact Hygiene:** Workflows MUST NOT read, echo, log, or package `.env*` files, private keys, tokens, or sensitive PII fields (`patient_id`, `mrn`, `ssn`, `dob`, `email`, `token`, etc.) into CI logs or uploaded `dist/` artifacts.

---

## 6. Acceptance Criteria

1. Opening or updating an unmerged `pull_request` targeting `master` triggers CI on Node 22 LTS, runs `npm ci`, `npm run lint`, `npm test`, and `npm run build`, cancels superseded runs on new pushes, and does not trigger CD (and closing a PR without merging does not trigger CD).
2. Direct pushes to `master`, PR merges into `master` (merge commit, squash, or rebase via `push` to `refs/heads/master`), or invoking `workflow_dispatch` on `master` runs all CI gates and, only upon passing, uploads `dist/` and deploys to the `github-pages` environment with `cancel-in-progress: false`.
3. `vite.config.ts` specifies `base: '/pokedex/'` so built assets in `dist/index.html` reference `/pokedex/...`.
4. Workflow YAML defines `permissions: contents: read` at the top/CI level, scopes `pages: write` + `id-token: write` strictly to the CD deploy job, and uses zero PATs or custom secrets.
5. Every `uses:` action reference in workflow YAML is pinned to a 40-character hexadecimal commit SHA accompanied by a version comment.
6. No secrets, `.env*` files, or PII are logged or included in deployed Pages artifacts.
