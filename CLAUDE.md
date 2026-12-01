# Aerial Firefighting

## Branches and releases

- `dev` is the default branch; `main` is production. Branch feature work from
  `dev` and open PRs into `dev`. Releases are a `dev` → `main` PR. Never commit
  or push straight to `main`.
- Commit, push and open PRs only when the user asks.
- **Not published yet.** The repo is private and has no GitHub Pages workflow.
  When the user asks to publish: make the repo public, copy
  `.github/workflows/deploy-pages.yml` from `x-alps-visualization`, enable Pages
  (`gh api -X POST repos/peterincan95/aerial-firefighting/pages -f build_type=workflow`)
  before the push that adds the workflow to `main`, set the homepage, then check
  the live site.
- Once published, when the user asks for a release, do all of it:
  1. Open a `dev` → `main` PR listing the PRs going live, and merge it with a
     merge commit, without deleting `dev`.
  2. Wait for the "Deploy to GitHub Pages" workflow run to finish, then check
     the live site (new code served, data loads, playback and camera work).
  3. Sync the release merge commit back with a `main` → `dev` PR, merged
     without deleting `main` (so no `--delete-branch`), then pull `dev`
     locally. This keeps the next release PR showing only new work.
- Everything in `public/` goes live on release, so don't put local-only tools
  or secrets there.

## Project notes

- Look and behaviour settings live in `src/config.js`; all UI text lives in
  `src/strings.js` (panel labels in `PANEL_COPY`, dev-only). App copy stays
  Lorem ipsum until the user supplies it.
- The dev panel and `window.__viz` only exist on the dev server
  (`import.meta.env.DEV`). Keep it that way.
- `data/` source files are gitignored (except `scene_boundary.json`);
  `public/data/` is the committed output of the scripts in `scripts/`, run in
  order: `prep_terrain.py`, `prep_flights.py`, `prep_imagery.py`,
  `prep_airports.py`, `prep_perimeters.py`, `prep_water.py`.
- `docs/build-guide.md` is the shared guide for apps like this one.
