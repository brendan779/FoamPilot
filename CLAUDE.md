# FoamPilot

Aerodynamics made simple: a desktop app that wraps OpenFOAM in a guided wizard.
macOS is the first-class release target; Windows and Linux builds still work.

## Layout

- `electron-ui/` Electron + React + TypeScript desktop app
  - `electron/main.ts` main process (windows, menus, IPC, settings)
  - `electron/docker-manager.ts` finds Docker, writes `.env`, runs `docker compose`
  - `electron/update-manager.ts` app and backend-container update checks
  - `electron/release-config.ts` the one place that names GitHub repos and the backend image
  - `src/` renderer (pages, wizard steps, 3D viewers)
- `backend/` FastAPI service that drives OpenFOAM (runs inside the container)
- `docker/` backend image (`Dockerfile`), dev compose, and the app-managed `docker-compose.prod.yml`
- `templates/` case templates baked into the image

## Commands

```bash
cd electron-ui
npm ci
npm run typecheck      # renderer + main process
npm test               # vitest
npm run dev:electron   # run the app against a backend on 127.0.0.1:9000
npm run dist:mac       # build the macOS DMG/ZIP (arm64 + x64), on a Mac

cd backend
pip install -r requirements.txt pytest httpx
python -m pytest -q

docker compose -f docker/docker-compose.yml up --build   # dev backend with hot reload
```

## Releases

`.github/workflows/release.yml` is run by hand (Actions → Release → Run workflow).
It always creates a **draft** GitHub release; publishing the draft is a deliberate
manual step. macOS builds are ad-hoc signed (no Apple Developer ID), so macOS
users update by downloading the new DMG; in-place auto-update is used on Windows/Linux.

## Conventions

- Settings live in the user data folder (`app.getPath("userData")`), never inside the app bundle.
- Anything platform-specific is guarded with `process.platform` and covered by a test where practical.
- Keep generated output (`dist/`, `electron-dist/`, `dist-electron/`, `.vite/`) out of git.
