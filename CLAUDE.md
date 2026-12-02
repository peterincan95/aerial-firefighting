# Aerial Firefighting

## Branches and releases

- `dev` is the default branch; `main` is production and deploys to GitHub Pages
  (https://peterincan95.github.io/aerial-firefighting/) on every push. Branch
  feature work from `dev` and open PRs into `dev`. Releases are a `dev` →
  `main` PR. Never commit or push straight to `main`.
- Commit, push and open PRs only when the user asks.
- When the user asks for a release, do all of it:
  1. Open a `dev` → `main` PR listing the PRs going live, and merge it with a
     merge commit, without deleting `dev`.
  2. Wait for the "Deploy to GitHub Pages" workflow run to finish, then check
     the live site (new code served, data loads, playback and camera work, no
     settings panel).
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
  `prep_airports.py`, `prep_perimeters.py`, `prep_water.py`, `prep_places.py`,
  `prep_dips.py`.
- `docs/build-guide.md` is the shared guide for apps like this one.
