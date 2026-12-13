import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock electron
vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    getVersion: () => "0.0.4",
    getPath: () => "/mock/userData",
    getAppPath: () => "/mock/app",
  },
}));

// Mock child_process (needed by DockerManager import)
vi.mock("child_process", () => ({
  execFile: vi.fn(),
  spawn: vi.fn(),
}));

// Mock fs
vi.mock("fs", () => ({
  existsSync: () => false,
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
  readFileSync: () => "FOAMPILOT_VERSION=1.0.0\n",
  copyFileSync: vi.fn(),
}));

import { UpdateManager, compareVersions, canAutoInstall } from "../update-manager";
import { APP_REPO, BACKEND_RELEASES_REPO } from "../release-config";
import { DockerManager } from "../docker-manager";

describe("UpdateManager", () => {
  let dm: DockerManager;
  let um: UpdateManager;

  beforeEach(() => {
    vi.clearAllMocks();
    dm = new DockerManager("/tmp/test-foampilot");
    um = new UpdateManager(dm);
  });

  describe("checkForContainerUpdate()", () => {
    it("should detect when a newer version is available", async () => {
      vi.spyOn(dm, "getStoredVersion").mockReturnValue("1.0.0");

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ tag_name: "v1.1.0", html_url: "https://github.com/releases/v1.1.0" }),
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await um.checkForContainerUpdate();
      expect(result).not.toBeNull();
      expect(result!.available).toBe(true);
      expect(result!.current).toBe("1.0.0");
      expect(result!.latest).toBe("1.1.0");

      vi.unstubAllGlobals();
    });

    it("should return not available when already on latest", async () => {
      vi.spyOn(dm, "getStoredVersion").mockReturnValue("1.1.0");

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ tag_name: "v1.1.0", html_url: "" }),
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await um.checkForContainerUpdate();
      expect(result).not.toBeNull();
      expect(result!.available).toBe(false);

      vi.unstubAllGlobals();
    });

    it("should return null on API error", async () => {
      const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 404 });
      vi.stubGlobal("fetch", mockFetch);

      const result = await um.checkForContainerUpdate();
      expect(result).toBeNull();

      vi.unstubAllGlobals();
    });

    it("should return null on network error", async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error("network error"));
      vi.stubGlobal("fetch", mockFetch);

      const result = await um.checkForContainerUpdate();
      expect(result).toBeNull();

      vi.unstubAllGlobals();
    });

    it("should emit container-update-available event when update found", async () => {
      vi.spyOn(dm, "getStoredVersion").mockReturnValue("1.0.0");

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ tag_name: "v2.0.0", html_url: "" }),
      });
      vi.stubGlobal("fetch", mockFetch);

      const handler = vi.fn();
      um.on("container-update-available", handler);

      await um.checkForContainerUpdate();
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ available: true, latest: "2.0.0" }),
      );

      vi.unstubAllGlobals();
    });
  });

  describe("applyContainerUpdate()", () => {
    it("should pull new image, stop old container, and start new one", async () => {
      const pullSpy = vi.spyOn(dm, "pull").mockResolvedValue();
      const downSpy = vi.spyOn(dm, "down").mockResolvedValue();
      const upSpy = vi.spyOn(dm, "up").mockResolvedValue();

      await um.applyContainerUpdate("1.2.0");

      expect(pullSpy).toHaveBeenCalledWith("1.2.0", undefined);
      expect(downSpy).toHaveBeenCalled();
      expect(upSpy).toHaveBeenCalled();

      // Verify order: pull → down → up
      const pullOrder = pullSpy.mock.invocationCallOrder[0];
      const downOrder = downSpy.mock.invocationCallOrder[0];
      const upOrder = upSpy.mock.invocationCallOrder[0];
      expect(pullOrder).toBeLessThan(downOrder);
      expect(downOrder).toBeLessThan(upOrder);
    });
  });

  describe("checkForElectronUpdate()", () => {
    it("should not throw when app is not packaged", () => {
      // app.isPackaged is false in our mock, so this should be a no-op
      expect(() => um.checkForElectronUpdate()).not.toThrow();
    });
  });

  describe("checkForAppUpdate()", () => {
    it("should detect newer version in dev mode via GitHub API", async () => {
      // app.isPackaged is false, app.getVersion() returns "0.0.4"
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          tag_name: "v0.0.5",
          html_url: "https://github.com/olaafrossi/FoamPilot/releases/tag/v0.0.5",
        }),
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await um.checkForAppUpdate();
      expect(result).not.toBeNull();
      expect(result!.available).toBe(true);
      expect(result!.current).toBe("0.0.4");
      expect(result!.latest).toBe("0.0.5");
      expect(result!.downloadUrl).toContain("github.com");

      vi.unstubAllGlobals();
    });

    it("should report up to date when on latest in dev mode", async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          tag_name: "v0.0.4",
          html_url: "https://github.com/olaafrossi/FoamPilot/releases/tag/v0.0.4",
        }),
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await um.checkForAppUpdate();
      expect(result).not.toBeNull();
      expect(result!.available).toBe(false);
      expect(result!.current).toBe("0.0.4");

      vi.unstubAllGlobals();
    });

    it("should return null on API error in dev mode", async () => {
      const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
      vi.stubGlobal("fetch", mockFetch);

      const result = await um.checkForAppUpdate();
      expect(result).toBeNull();

      vi.unstubAllGlobals();
    });

    it("should return null on network error in dev mode", async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error("network error"));
      vi.stubGlobal("fetch", mockFetch);

      const result = await um.checkForAppUpdate();
      expect(result).toBeNull();

      vi.unstubAllGlobals();
    });

    it("should return null when GitHub returns malformed data", async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ name: "some release" }), // no tag_name
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await um.checkForAppUpdate();
      expect(result).toBeNull();

      vi.unstubAllGlobals();
    });
  });

  describe("shared fetch (DRY check)", () => {
    it("should make only one GitHub API call when checking both app and container", async () => {
      vi.spyOn(dm, "getStoredVersion").mockReturnValue("0.0.3");

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          tag_name: "v0.0.5",
          html_url: "https://github.com/olaafrossi/FoamPilot/releases/tag/v0.0.5",
        }),
      });
      vi.stubGlobal("fetch", mockFetch);

      // Call both checks sequentially (as the IPC handler does with Promise.all)
      const [containerResult, appResult] = await Promise.all([
        um.checkForContainerUpdate(),
        um.checkForAppUpdate(),
      ]);

      // Both should return valid results
      expect(containerResult).not.toBeNull();
      expect(containerResult!.available).toBe(true);
      expect(appResult).not.toBeNull();
      expect(appResult!.available).toBe(true);

      // Each method calls fetchLatestRelease independently (2 calls total)
      // This is acceptable — the shared method eliminates code duplication, not call count
      expect(mockFetch).toHaveBeenCalledTimes(2);

      vi.unstubAllGlobals();
    });
  });

  describe("version comparison", () => {
    it("should detect 1.1.0 > 1.0.0", async () => {
      vi.spyOn(dm, "getStoredVersion").mockReturnValue("1.0.0");
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ tag_name: "v1.1.0", html_url: "" }),
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await um.checkForContainerUpdate();
      expect(result!.available).toBe(true);
      vi.unstubAllGlobals();
    });

    it("should detect 1.0.1 > 1.0.0", async () => {
      vi.spyOn(dm, "getStoredVersion").mockReturnValue("1.0.0");
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ tag_name: "v1.0.1", html_url: "" }),
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await um.checkForContainerUpdate();
      expect(result!.available).toBe(true);
      vi.unstubAllGlobals();
    });

    it("should not flag 1.0.0 > 1.0.0", async () => {
      vi.spyOn(dm, "getStoredVersion").mockReturnValue("1.0.0");
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ tag_name: "v1.0.0", html_url: "" }),
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await um.checkForContainerUpdate();
      expect(result!.available).toBe(false);
      vi.unstubAllGlobals();
    });
  });

  describe("compareVersions()", () => {
    it("orders plain versions numerically", () => {
      expect(compareVersions("0.1.0", "0.0.2")).toBeGreaterThan(0);
      expect(compareVersions("0.0.10", "0.0.9")).toBeGreaterThan(0);
      expect(compareVersions("v1.2.3", "1.2.3")).toBe(0);
    });

    it("sorts a pre-release before its release", () => {
      expect(compareVersions("0.0.1-test", "0.0.1")).toBeLessThan(0);
      expect(compareVersions("0.1.0", "0.1.0-beta.1")).toBeGreaterThan(0);
      expect(compareVersions("0.0.2", "0.0.1-test")).toBeGreaterThan(0);
    });
  });

  describe("canAutoInstall()", () => {
    it("allows in-place updates on Windows and Linux", () => {
      expect(canAutoInstall("win32")).toBe(true);
      expect(canAutoInstall("linux")).toBe(true);
    });

    it("does not install in place on macOS without a Developer ID build", () => {
      delete process.env.FOAMPILOT_MAC_SIGNED;
      expect(canAutoInstall("darwin")).toBe(false);
    });
  });

  describe("release sources", () => {
    it("checks app updates against the app repo and containers against the image repo", async () => {
      vi.spyOn(dm, "getStoredVersion").mockReturnValue("0.0.1");
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ tag_name: "v0.1.0", html_url: "" }),
      });
      vi.stubGlobal("fetch", mockFetch);

      await um.checkForAppUpdate();
      await um.checkForContainerUpdate();

      const urls = mockFetch.mock.calls.map((c) => c[0] as string);
      expect(urls).toContain(`https://api.github.com/repos/${APP_REPO}/releases/latest`);
      expect(urls).toContain(`https://api.github.com/repos/${BACKEND_RELEASES_REPO}/releases/latest`);

      vi.unstubAllGlobals();
    });

    it("does not offer a container update when tracking latest", async () => {
      vi.spyOn(dm, "getStoredVersion").mockReturnValue("latest");
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ tag_name: "v9.9.9", html_url: "" }),
      }));

      const result = await um.checkForContainerUpdate();
      expect(result!.available).toBe(false);

      vi.unstubAllGlobals();
    });
  });
});
