/**
 * Where FoamPilot gets its releases and its backend container from.
 *
 * Everything that names a GitHub repository or a container image lives here,
 * so moving the app or the backend to a different owner is a one-file change.
 *
 * - APP_REPO: GitHub repo whose Releases deliver new versions of this desktop app.
 * - BACKEND_IMAGE: container image for the OpenFOAM + FastAPI backend.
 * - BACKEND_RELEASES_REPO: GitHub repo whose release tags match BACKEND_IMAGE tags.
 *   Container updates follow this repo, not APP_REPO, because the image is
 *   versioned by whoever publishes it.
 * - BACKEND_PLATFORM: platform passed to docker compose. The current image is
 *   published for linux/amd64 only, so Apple Silicon runs it under emulation
 *   (Docker Desktop's Rosetta option makes this much faster). Set to "" once a
 *   multi-arch image (linux/amd64 + linux/arm64) is published, and Docker will
 *   pick the native one.
 */
export const APP_REPO = "brendan779/FoamPilot";
export const BACKEND_IMAGE = "ghcr.io/olaafrossi/foampilot";
export const BACKEND_RELEASES_REPO = "olaafrossi/FoamPilot";
export const BACKEND_PLATFORM = "linux/amd64";

export function releasesApiUrl(repo: string): string {
  return `https://api.github.com/repos/${repo}/releases/latest`;
}

export function releasesPageUrl(repo: string): string {
  return `https://github.com/${repo}/releases/latest`;
}
