import type { Page } from "@playwright/test";
import type { SystemSnapshot } from "../../src/system/index.js";
import { expect, settle, test } from "./fixture.js";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

const LOW_SNAPSHOT: SystemSnapshot = {
  timestamp: 10_000,
  platform: "linux",
  uptimeSec: 3600,
  cpu: {
    usagePercent: 4,
    cores: [4, 4, 4, 4],
    loadAvg: [0.1, 0.1, 0.1],
    temperatureC: 38,
    model: "AMD Ryzen AI Max+ 395",
  },
  memory: {
    totalBytes: 16 * GIB,
    usedBytes: 8 * GIB,
    freeBytes: 6 * GIB,
    cachedBytes: 2 * GIB,
    swapTotalBytes: 4 * GIB,
    swapUsedBytes: 0,
  },
  gpus: [
    {
      index: 0,
      name: "RTX 5090",
      vendor: "nvidia",
      utilizationPercent: 5,
      vramUsedBytes: 2 * GIB,
      vramTotalBytes: 24 * GIB,
      temperatureC: 9,
      powerWatts: 9,
      powerLimitWatts: 450,
      fanPercent: 5,
    },
  ],
  disks: [
    {
      mount: "/",
      device: "/dev/nvme0n1p2",
      fsType: "ext4",
      totalBytes: 500 * GIB,
      usedBytes: 25 * GIB,
      availableBytes: 475 * GIB,
      readBytesPerSec: 0,
      writeBytesPerSec: 0,
      iops: 4,
    },
  ],
};

const HIGH_SNAPSHOT: SystemSnapshot = {
  timestamp: 20_000,
  platform: "linux",
  uptimeSec: 3610,
  cpu: {
    usagePercent: 100,
    cores: [100, 100, 100, 100],
    loadAvg: [8.0, 7.5, 6.2],
    temperatureC: 100,
    model: "AMD Ryzen AI Max+ 395",
  },
  memory: {
    totalBytes: 128 * GIB,
    usedBytes: 128 * GIB,
    freeBytes: 100 * GIB,
    cachedBytes: 100 * GIB,
    swapTotalBytes: 16 * GIB,
    swapUsedBytes: 8 * GIB,
  },
  gpus: [
    {
      index: 0,
      name: "RTX 5090",
      vendor: "nvidia",
      utilizationPercent: 100,
      vramUsedBytes: 24 * GIB,
      vramTotalBytes: 24 * GIB,
      temperatureC: 100,
      powerWatts: 450,
      powerLimitWatts: 450,
      fanPercent: 100,
    },
  ],
  disks: [
    {
      mount: "/",
      device: "/dev/nvme0n1p2",
      fsType: "ext4",
      totalBytes: 500 * GIB,
      usedBytes: 500 * GIB,
      availableBytes: 0,
      readBytesPerSec: 500 * MIB,
      writeBytesPerSec: 499.9 * MIB,
      iops: 9999,
    },
  ],
};

interface StripMetricsRect {
  strip: { x: number; width: number; height: number; overflows: boolean };
  metrics: Record<string, { x: number; width: number; height: number }>;
  pageOverflows: boolean;
}

async function measureStrip(page: Page, variant: "bar" | "compact"): Promise<StripMetricsRect> {
  return page.evaluate(async (v) => {
    await document.fonts.ready;
    const candidates = Array.from(document.querySelectorAll<HTMLElement>(`[data-variant="${v}"]`));
    const strip = candidates.find((el) => el.checkVisibility());
    if (!strip) throw new Error(`No visible SystemStatusStrip with variant=${v}`);
    const sRect = strip.getBoundingClientRect();
    const metrics: Record<string, { x: number; width: number; height: number }> = {};
    for (const metric of Array.from(strip.querySelectorAll<HTMLElement>("[data-metric]"))) {
      const name = metric.getAttribute("data-metric") ?? "";
      const r = metric.getBoundingClientRect();
      metrics[name] = {
        x: Math.round(r.x * 100) / 100,
        width: Math.round(r.width * 100) / 100,
        height: Math.round(r.height * 100) / 100,
      };
    }
    return {
      strip: {
        x: Math.round(sRect.x * 100) / 100,
        width: Math.round(sRect.width * 100) / 100,
        height: Math.round(sRect.height * 100) / 100,
        overflows: strip.scrollWidth > strip.clientWidth + 1,
      },
      metrics,
      pageOverflows: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  }, variant);
}

async function measureRamBreakdown(page: Page): Promise<{
  container: { width: number; height: number; overflows: boolean };
  groups: Array<{ x: number; y: number; width: number; height: number }>;
}> {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const headings = Array.from(document.querySelectorAll("h3"));
    const memHeading = headings.find((h) => h.textContent?.trim() === "Memory");
    const card = memHeading?.closest("section");
    const paragraph = card?.querySelector("p");
    if (!paragraph) throw new Error("Memory card breakdown paragraph not found");
    const pRect = paragraph.getBoundingClientRect();
    const groups = Array.from(paragraph.children).map((el) => {
      const r = el.getBoundingClientRect();
      return {
        x: Math.round(r.x * 100) / 100,
        y: Math.round(r.y * 100) / 100,
        width: Math.round(r.width * 100) / 100,
        height: Math.round(r.height * 100) / 100,
      };
    });
    return {
      container: {
        width: Math.round(pRect.width * 100) / 100,
        height: Math.round(pRect.height * 100) / 100,
        overflows: paragraph.scrollWidth > paragraph.clientWidth + 1,
      },
      groups,
    };
  });
}

test.use({ scenario: "default" });
test("shows live telemetry and the workspace database", async ({ page, open, checkA11y }) => {
  await open("system");

  for (const name of ["CPU", "Memory", "Storage"]) {
    await expect(page.getByRole("heading", { level: 3, name, exact: true })).toBeVisible();
  }
  // The first sample draws two points. Rates, such as disk throughput, need a later one.
  const cpu = page.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "CPU", exact: true }) });
  await expect.poll(async () => (await cpu.locator("polyline").getAttribute("points"))?.split(" ").length).toBeGreaterThan(2);
  await expect(page.getByRole("progressbar", { name: "Memory usage", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "SQLite database" })).toBeVisible();
  await expect(page.getByRole("row", { name: /^todos 12$/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pelen capability spectrum" })).toBeVisible();
  await checkA11y("system");
});

test("keeps SystemStatusStrip bounding boxes stable between single-digit and 3-digit metrics", async ({ page, open }) => {
  let current = LOW_SNAPSHOT;
  const routePattern = "**/api/system/stream";
  await page.route(routePattern, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: `event: snapshot\ndata: ${JSON.stringify(current)}\n\n`,
    });
  });

  try {
    // Desktop (1280px): verify both bar (main view) and compact (sidebar footer)
    await open("system");
    const barStrip = page.locator('[data-variant="bar"]');
    await expect(barStrip.locator('[data-metric="cpu"]')).toContainText("4.0%");
    await expect(barStrip.locator('[data-metric="ram"]')).toContainText("8.0 GiB");
    const desktopBarLow = await measureStrip(page, "bar");
    const desktopCompactLow = await measureStrip(page, "compact");
    const desktopRamLow = await measureRamBreakdown(page);

    current = HIGH_SNAPSHOT;
    await open("system");
    await expect(barStrip.locator('[data-metric="cpu"]')).toContainText("100.0%");
    await expect(barStrip.locator('[data-metric="ram"]')).toContainText("128.0 GiB");
    const desktopBarHigh = await measureStrip(page, "bar");
    const desktopCompactHigh = await measureStrip(page, "compact");
    const desktopRamHigh = await measureRamBreakdown(page);

    expect(desktopBarLow.pageOverflows).toBe(false);
    expect(desktopBarHigh.pageOverflows).toBe(false);
    expect(desktopBarLow.strip.overflows).toBe(false);
    expect(desktopBarHigh.strip.overflows).toBe(false);
    expect(desktopCompactLow.strip.overflows).toBe(false);
    expect(desktopCompactHigh.strip.overflows).toBe(false);
    expect(desktopRamLow.container.overflows).toBe(false);
    expect(desktopRamHigh.container.overflows).toBe(false);

    expect(desktopBarHigh.strip).toEqual(desktopBarLow.strip);
    expect(desktopBarHigh.metrics).toEqual(desktopBarLow.metrics);
    expect(desktopCompactHigh.strip).toEqual(desktopCompactLow.strip);
    expect(desktopCompactHigh.metrics).toEqual(desktopCompactLow.metrics);
    expect(desktopRamHigh).toEqual(desktopRamLow);

    // Mobile (390px): verify bar strip, memory card breakdown, and compact strip inside navigation drawer
    await page.setViewportSize({ width: 390, height: 844 });
    current = LOW_SNAPSHOT;
    await open("system");
    await expect(barStrip.locator('[data-metric="cpu"]')).toContainText("4.0%");
    const mobileBarLow = await measureStrip(page, "bar");
    const mobileRamLow = await measureRamBreakdown(page);
    await page.getByRole("button", { name: "Open navigation" }).click();
    await settle(page);
    const mobileCompactLow = await measureStrip(page, "compact");

    current = HIGH_SNAPSHOT;
    await open("system");
    await expect(barStrip.locator('[data-metric="cpu"]')).toContainText("100.0%");
    const mobileBarHigh = await measureStrip(page, "bar");
    const mobileRamHigh = await measureRamBreakdown(page);
    await page.getByRole("button", { name: "Open navigation" }).click();
    await settle(page);
    const mobileCompactHigh = await measureStrip(page, "compact");

    expect(mobileBarLow.pageOverflows).toBe(false);
    expect(mobileBarHigh.pageOverflows).toBe(false);
    expect(mobileBarLow.strip.overflows).toBe(false);
    expect(mobileBarHigh.strip.overflows).toBe(false);
    expect(mobileCompactLow.strip.overflows).toBe(false);
    expect(mobileCompactHigh.strip.overflows).toBe(false);
    expect(mobileRamLow.container.overflows).toBe(false);
    expect(mobileRamHigh.container.overflows).toBe(false);

    expect(mobileBarHigh.strip).toEqual(mobileBarLow.strip);
    expect(mobileBarHigh.metrics).toEqual(mobileBarLow.metrics);
    expect(mobileCompactHigh.strip).toEqual(mobileCompactLow.strip);
    expect(mobileCompactHigh.metrics).toEqual(mobileCompactLow.metrics);
    expect(mobileRamHigh).toEqual(mobileRamLow);
  } finally {
    await page.unroute(routePattern);
  }
});
