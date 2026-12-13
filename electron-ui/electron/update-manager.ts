import { EventEmitter } from "events";
import { app } from "electron";
import type { DockerManager } from "./docker-manager.ts";
import {
  APP_REPO,
  BACKEND_RELEASES_REPO,
  releasesApiUrl,
  releasesPageUrl,
} from "./release-config.ts";

export interface ContainerUpdateInfo {
  available: boolean;
  current: string;
  latest: string;
}

export interface AppUpdateInfo {
  available: boolean;
  current: string;
  latest: string;
  downloadUrl?: string;
}

interface GitHubRelease {
  tag_name: string;
  html_url: string;
}

/**
 * Whether electron-updater can install updates in place on this platform.
 *
 * On macOS, Squirrel.Mac only installs an update whose code signature it can
 * validate against a Developer ID. FoamPilot's macOS builds are ad-hoc signed
 * (no Apple Developer account), so in-place updates would download and then
 * fail. There we only check GitHub and offer the download page instead.
 * Set FOAMPILOT_MAC_SIGNED=1 once builds are Developer ID signed.
 */
export function canAutoInstall(platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== "darwin") return true;
  return process.env.FOAMPILOT_MAC_SIGNED === "1";
}

/**
 * Compare two version strings (semver-ish, optional leading "v").
 * Returns >0 if a > b, 0 if equal, <0 if a < b.
 * A pre-release ("1.0.0-test") sorts before its release ("1.0.0").
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const s = v.replace(/^v/, "");
    const dash = s.indexOf("-");
    const core = dash === -1 ? s : s.slice(0, dash);
    const pre = dash === -1 ? "" : s.slice(dash + 1);
    return { nums: core.split(".").map((n) => parseInt(n, 10) || 0), pre };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const diff = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0);
    if (diff !== 0) return diff;
  }
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

export class UpdateManager extends EventEmitter {
  private dockerManager: DockerManager;

  constructor(dockerManager: DockerManager) {
    super();
    this.dockerManager = dockerManager;
  }

  /** Fetch the latest published release of a GitHub repo. */
  private async fetchLatestRelease(repo: string): Promise<GitHubRelease | null> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      const res = await fetch(releasesApiUrl(repo), {
        signal: controller.signal,
        headers: { Accept: "application/vnd.github.v3+json" },
      });
      clearTimeout(timeout);
      if (!res.ok) return null;

      const data = await res.json();
      const tagName = data.tag_name as string | undefined;
      if (!tagName) return null;
      return { tag_name: tagName, html_url: data.html_url || releasesPageUrl(repo) };
    } catch {
      return null;
    }
  }

  /** Background app update on launch. Only when packaged and installable in place. */
  checkForElectronUpdate(): void {
    if (!app.isPackaged || !canAutoInstall()) return;

    try {
      const { autoUpdater } = require("electron-updater");
      autoUpdater.autoDownload = true;
      autoUpdater.autoInstallOnAppQuit = true;
      autoUpdater.on("update-available", (info: any) => this.emit("electron-update-available", info));
      autoUpdater.on("update-downloaded", (info: any) => this.emit("electron-update-downloaded", info));
      autoUpdater.checkForUpdatesAndNotify();
    } catch {
      // electron-updater not available
    }
  }

  /** App update check with feedback, for the Settings page. */
  async checkForAppUpdate(): Promise<AppUpdateInfo | null> {
    const current = app.getVersion();

    if (app.isPackaged && canAutoInstall()) {
      try {
        const { autoUpdater } = require("electron-updater");
        const result = await autoUpdater.checkForUpdates();
        if (result?.updateInfo) {
          const latest = result.updateInfo.version;
          return { available: compareVersions(latest, current) > 0, current, latest };
        }
        return { available: false, current, latest: current };
      } catch {
        // Fall through to the GitHub API check
      }
    }

    const release = await this.fetchLatestRelease(APP_REPO);
    if (!release) return null;
    const latest = release.tag_name.replace(/^v/, "");
    return {
      available: compareVersions(latest, current) > 0,
      current,
      latest,
      downloadUrl: release.html_url,
    };
  }

  /** Check the backend image's releases for a newer container tag. */
  async checkForContainerUpdate(): Promise<ContainerUpdateInfo | null> {
    const release = await this.fetchLatestRelease(BACKEND_RELEASES_REPO);
    if (!release) return null;

    const latest = release.tag_name.replace(/^v/, "");
    if (!latest) return null;
    const current = this.dockerManager.getStoredVersion() || "0.0.0";
    // "latest" means the user already tracks the newest image.
    const available = current !== "latest" && compareVersions(latest, current) > 0;

    const info: ContainerUpdateInfo = { available, current, latest };
    if (available) this.emit("container-update-available", info);
    return info;
  }

  /** Apply a container update: update .env, pull, recreate. */
  async applyContainerUpdate(tag: string, onProgress?: (line: string) => void): Promise<void> {
    await this.dockerManager.pull(tag, onProgress);
    await this.dockerManager.down();
    await this.dockerManager.up();
  }
}
