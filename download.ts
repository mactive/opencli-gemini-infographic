/**
 * gemini/download — Download all generated images from a Gemini conversation page.
 *
 * Navigates to the conversation URL, scrolls to trigger lazy-loading,
 * finds every generated image (lh3.googleusercontent.com/gg/…), clicks
 * its native download button, waits for the snack-bar completion notice,
 * and reports results.
 *
 * Usage:
 *   opencli gemini download --url https://gemini.google.com/app/xxx
 *   opencli gemini download --url https://gemini.google.com/app/xxx --start 3
 */
import { cli, Strategy } from '@jackwener/opencli/registry';
import type { IPage, CommandArgs } from '@jackwener/opencli/registry';

/** Poll until a JS expression returns truthy, or timeout. */
async function pollUntil(
  page: IPage,
  checkJs: string,
  timeoutMs: number,
  pollIntervalMs = 500,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await page.evaluate(checkJs);
    if (ok) return true;
    await page.wait(pollIntervalMs);
  }
  return false;
}

cli({
  site: 'gemini',
  name: 'download',
  description: 'Download all generated images from a Gemini conversation page',
  domain: 'gemini.google.com',
  strategy: Strategy.COOKIE,
  args: [
    {
      name: 'url',
      required: true,
      positional: true,
      help: 'Gemini conversation URL',
    },
    {
      name: 'start',
      type: 'number',
      default: 1,
      help: 'Start from image index N (1-based, for resuming)',
    },
    {
      name: 'retries',
      type: 'number',
      default: 3,
      help: 'Retry attempts per image',
    },
  ],
  columns: ['index', 'total', 'status'],
  func: async (page: IPage, kwargs: CommandArgs) => {
    const url = kwargs['url'] as string;
    const startIdx = Math.max(0, (kwargs['start'] as number) - 1);
    const maxRetries = kwargs['retries'] as number;

    // Navigate to the conversation page
    await page.goto(url, { waitUntil: 'load', settleMs: 3000 });
    await page.wait(3000);

    // Scroll the chat container upward repeatedly to trigger lazy-load
    // (Gemini loads older images as you scroll up)
    let sameCount = 0;
    let lastScrollTop = -1;
    while (sameCount < 3) {
      const scrollTop = await page.evaluate(`
        (() => {
          const c = document.querySelector('.chat-history-scroll-container');
          if (!c) return -1;
          c.scrollBy(0, -800);
          return c.scrollTop;
        })()
      `);
      await page.wait(1200);
      if (scrollTop === lastScrollTop) sameCount++;
      else { sameCount = 0; lastScrollTop = scrollTop as number; }
    }
    await page.wait(1000);

    // Collect all unique generated-image srcs
    const allSrcs = await page.evaluate(`
      (() => {
        const imgs = document.querySelectorAll('img[src*="lh3.googleusercontent.com/gg/"]');
        return [...new Set([...imgs].map(img => img.src))];
      })()
    `) as string[];

    if (!allSrcs || allSrcs.length === 0) {
      return [{ index: 0, total: 0, status: 'no generated images found on page' }];
    }

    const total = allSrcs.length;
    const results: Array<{ index: number; total: number; status: string }> = [];

    for (let i = startIdx; i < allSrcs.length; i++) {
      const src = allSrcs[i];
      let success = false;

      for (let attempt = 0; attempt < maxRetries && !success; attempt++) {
        // Scroll the matching image's download button into view and click it
        const clicked = await page.evaluate(`
          (() => {
            const imgs = document.querySelectorAll('img[src*="lh3.googleusercontent.com/gg/"]');
            for (const img of imgs) {
              if (img.src !== ${JSON.stringify(src)}) continue;
              const overlay = img.closest('.overlay-container');
              if (!overlay) continue;
              const btn = overlay.querySelector('button[data-test-id="download-generated-image-button"]');
              if (!btn) continue;
              btn.scrollIntoView({ behavior: 'smooth', block: 'center' });
              btn.click();
              return true;
            }
            return false;
          })()
        `);

        if (!clicked) {
          results.push({ index: i + 1, total, status: 'skip: download button not found' });
          break;
        }

        // Wait for the snack-bar "Downloading" notice
        const started = await pollUntil(
          page,
          `(() => {
            const el = document.querySelector('.mat-mdc-snack-bar-label');
            if (!el) return false;
            const t = el.textContent || '';
            return t.includes('正在下载') || t.includes('Downloading') || t.includes('下载');
          })()`,
          10_000,
        );

        if (!started) {
          if (attempt < maxRetries - 1) {
            await page.wait(1000);
            continue;
          }
          results.push({ index: i + 1, total, status: 'error: download did not start' });
          break;
        }

        // Wait for "Downloaded" / completion notice
        const finished = await pollUntil(
          page,
          `(() => {
            const el = document.querySelector('.mat-mdc-snack-bar-label');
            if (!el) return false;
            const t = el.textContent || '';
            return t.includes('已下载') || t.includes('Downloaded') || t.includes('Complete');
          })()`,
          60_000,
          1000,
        );

        if (finished) {
          success = true;
          results.push({ index: i + 1, total, status: 'downloaded' });
          await page.wait(1000);
        } else {
          if (attempt < maxRetries - 1) {
            await page.wait(1000);
          } else {
            results.push({ index: i + 1, total, status: 'error: download timed out' });
          }
        }
      }
    }

    return results;
  },
});
