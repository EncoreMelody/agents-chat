// The headless browser that Playwright installed on this PC, or else the Chrome that is here.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

export function openBrowser() {
  const root = join(process.env.LOCALAPPDATA, "ms-playwright");
  if (!existsSync(root)) return chromium.launch({ channel: "chrome" });
  const dir = join(root, readdirSync(root).filter((d) => d.startsWith("chromium_headless_shell")).sort().at(-1));
  return chromium.launch({ executablePath: join(dir, readdirSync(dir, { recursive: true }).find((f) => /headless[-_]shell\.exe$/.test(f))) });
}
