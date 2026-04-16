/**
 * gemini/parsemd — Parse a markdown file into numbered sections.
 *
 * Splits on the first heading level found (e.g. all "## " headings),
 * or falls back to "---" / "***" horizontal-rule separators.
 * No browser required; runs fully locally.
 *
 * Usage:
 *   opencli gemini parsemd ./prompts.md
 *   opencli gemini parsemd ./prompts.md --start 5
 */
import { cli, Strategy } from '@jackwener/opencli/registry';
import { readFileSync } from 'fs';
import { resolve } from 'path';

/** Split markdown content into sections by heading level or HR separators. */
function splitMarkdown(content: string): string[] {
  const lines = content.split('\n');

  // Detect first heading's level (e.g. "##" → prefix "## ")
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
      // Separators are discarded; headings start the new section
      current = isSeparator ? [] : [line];
    } else {
      current.push(line);
    }
  }
  const last = current.join('\n').trim();
  if (last) sections.push(last);

  return sections;
}

cli({
  site: 'gemini',
  name: 'parsemd',
  description: 'Parse a markdown file into numbered sections (no browser needed)',
  browser: false,
  strategy: Strategy.PUBLIC,
  args: [
    {
      name: 'file',
      required: true,
      positional: true,
      help: 'Path to the markdown file',
    },
    {
      name: 'start',
      type: 'number',
      default: 1,
      help: 'Show sections from this index onward (1-based)',
    },
  ],
  columns: ['index', 'chars', 'preview'],
  func: async (_page, kwargs) => {
    const filePath = resolve(kwargs['file'] as string);
    const content = readFileSync(filePath, 'utf-8');
    const sections = splitMarkdown(content);
    const startIdx = Math.max(0, (kwargs['start'] as number) - 1);

    return sections.slice(startIdx).map((s, i) => ({
      index: startIdx + i + 1,
      chars: s.length,
      preview:
        s.trim().slice(0, 100).replace(/\n/g, ' ') +
        (s.trim().length > 100 ? '…' : ''),
    }));
  },
});
