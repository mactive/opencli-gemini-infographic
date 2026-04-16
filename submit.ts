/**
 * gemini/submit — Submit markdown sections to Gemini for image generation.
 *
 * Reads a markdown file, splits it into sections (same logic as parsemd),
 * navigates to the given Gemini conversation URL, switches to Pro mode,
 * and submits each section sequentially — waiting for generation to complete
 * before moving to the next.
 *
 * Usage:
 *   opencli gemini submit ./prompts.md --url https://gemini.google.com/app/xxx
 *   opencli gemini submit ./prompts.md --url https://gemini.google.com/app/xxx --start 5
 */
import { cli, Strategy } from '@jackwener/opencli/registry';
import type { IPage, CommandArgs } from '@jackwener/opencli/registry';
import { readFileSync } from 'fs';
import { resolve } from 'path';

function splitMarkdown(content: string): string[] {
  const lines = content.split('\n');
  let headingPrefix: string | null = null;
  for (const line of lines) {
    const m = line.match(/^(#{1,6}) /);
    if (m) { headingPrefix = m[1]; break; }
  }

  const sections: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    const isHeading = headingPrefix != null && line.startsWith(headingPrefix + ' ');
    const isSeparator = line.trim() === '***' || line.trim() === '---';
    if (isHeading || isSeparator) {
      const s = current.join('\n').trim();
      if (s) sections.push(s);
      current = isSeparator ? [] : [line];
    } else {
      current.push(line);
    }
  }
  const last = current.join('\n').trim();
  if (last) sections.push(last);
  return sections;
}

/**
 * Poll a JS expression (must return truthy) until it passes or timeout elapses.
 * Returns true if condition was met, false if timed out.
 */
async function pollUntil(
  page: IPage,
  checkJs: string,
  timeoutMs: number,
  pollIntervalMs = 1500,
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
  name: 'submit',
  description: 'Submit markdown sections to Gemini for image generation',
  domain: 'gemini.google.com',
  strategy: Strategy.COOKIE,
  args: [
    {
      name: 'file',
      required: true,
      positional: true,
      help: 'Path to the markdown file',
    },
    {
      name: 'url',
      type: 'string',
      required: true,
      help: 'Gemini conversation URL to navigate to',
    },
    {
      name: 'start',
      type: 'number',
      default: 1,
      help: 'Resume from section N (1-based)',
    },
    {
      name: 'pro',
      type: 'boolean',
      default: true,
      help: 'Switch to Pro mode before submitting',
    },
    {
      name: 'timeout',
      type: 'number',
      default: 300,
      help: 'Max seconds to wait for each generation to finish',
    },
  ],
  columns: ['section', 'total', 'status', 'elapsed'],
  func: async (page: IPage, kwargs: CommandArgs) => {
    const filePath = resolve(kwargs['file'] as string);
    const content = readFileSync(filePath, 'utf-8');
    const sections = splitMarkdown(content);
    const startIdx = Math.max(0, (kwargs['start'] as number) - 1);
    const genTimeoutMs = (kwargs['timeout'] as number) * 1000;
    const url = kwargs['url'] as string;
    const usePro = kwargs['pro'] as boolean;

    // Navigate to conversation
    await page.goto(url, { waitUntil: 'load', settleMs: 3000 });
    await page.wait(3000);

    // Optionally switch to Pro mode
    if (usePro) {
      const switched = await page.evaluate(`
        (async () => {
          const modeBtn = document.querySelector('button[data-test-id="bard-mode-menu-button"]');
          if (!modeBtn) return false;
          modeBtn.click();
          await new Promise(r => setTimeout(r, 800));
          const proBtn = document.querySelector('button[data-test-id="bard-mode-option-pro"]');
          if (!proBtn) return false;
          proBtn.click();
          await new Promise(r => setTimeout(r, 800));
          return true;
        })()
      `);
      if (!switched) {
        // Non-fatal: mode button may not exist on all accounts
      }
    }

    const results: Array<{
      section: number;
      total: number;
      status: string;
      elapsed: string;
    }> = [];

    for (let i = startIdx; i < sections.length; i++) {
      const section = sections[i];
      const t0 = Date.now();

      // Wait for input to be ready (send button in submit state)
      const inputReady = await pollUntil(
        page,
        `!!document.querySelector('button.send-button.submit')`,
        60_000,
        1000,
      );
      if (!inputReady) {
        results.push({
          section: i + 1,
          total: sections.length,
          status: 'error: input not ready',
          elapsed: `${((Date.now() - t0) / 1000).toFixed(1)}s`,
        });
        continue;
      }

      // Fill the input via execCommand (works with Quill editor)
      const filled = await page.evaluate(`
        (() => {
          const el = document.querySelector('div.ql-editor[contenteditable="true"]');
          if (!el) return false;
          el.focus();
          document.execCommand('selectAll', false, null);
          document.execCommand('insertText', false, ${JSON.stringify(section)});
          return true;
        })()
      `);
      if (!filled) {
        results.push({
          section: i + 1,
          total: sections.length,
          status: 'error: input element not found',
          elapsed: `${((Date.now() - t0) / 1000).toFixed(1)}s`,
        });
        continue;
      }

      await page.wait(500);

      // Submit with Cmd+Enter (Meta+Enter)
      await page.pressKey('Meta+Enter');
      await page.wait(1500);

      // Wait for stop state (generation started) — non-fatal if missed
      await pollUntil(
        page,
        `!!document.querySelector('button.send-button.stop')`,
        15_000,
        500,
      );

      // Wait for submit state (generation finished)
      const done = await pollUntil(
        page,
        `!!document.querySelector('button.send-button.submit')`,
        genTimeoutMs,
        2000,
      );

      const elapsed = `${((Date.now() - t0) / 1000).toFixed(1)}s`;
      results.push({
        section: i + 1,
        total: sections.length,
        status: done ? 'done' : 'timeout',
        elapsed,
      });

      await page.wait(1000);
    }

    return results;
  },
});
