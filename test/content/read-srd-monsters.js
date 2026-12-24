// Reads all 330 stat blocks out of the SRD PDF and writes them to srd-monsters.txt, which
// monsters.content.js compares the simulator's data with. Only needed again for a new SRD:
//
//   node test/content/read-srd-monsters.js SRD_CC_v5.2.1.pdf
//
// Needs pdftotext (from Poppler). Each page is read as a left and a right half, because reading
// it whole mixes the two columns. Nothing here knows the simulator's data.

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PAGES = { first: 258, last: 364 };
const MIDDLE = 297; // points from the left edge
const TYPE_LINE = /^(?:Tiny|Small|Medium|Large|Huge|Gargantuan)\b.*, /;
const FOOTER = /^(?:\d+ )?System Reference Document 5\.2\.1(?: \d+)?$/;

const HEADER = `# The 330 stat blocks of the SRD, exactly as pdftotext reads them from SRD_CC_v5.2.1.pdf
# (read-srd-monsters.js). Only page footers and the headings between stat blocks are left out.
# monsters.content.js compares the simulator's data with this text. Never edit it to make a test pass.
# From the System Reference Document 5.2.1 by Wizards of the Coast LLC, CC BY 4.0.
`;

/** One column of a page, as lines. */
function column(pdf, page, left) {
  const box = ['-x', left, '-y', 0, '-W', MIDDLE, '-H', 783];
  const text = execFileSync('pdftotext', ['-f', page, '-l', page, ...box, '-layout', '-enc', 'UTF-8', pdf, '-'].map(String), { encoding: 'utf8' });
  return text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter((line) => line && !FOOTER.test(line));
}

const lines = [];
for (let page = PAGES.first; page <= PAGES.last; page++) {
  for (const left of [0, MIDDLE]) for (const text of column(process.argv[2], page, left)) lines.push({ page, text });
}
// A stat block starts at the line with its size and type. Its name is the line before.
const starts = lines.flatMap(({ text }, i) => (TYPE_LINE.test(text) && lines[i + 1]?.text.startsWith('AC ') ? [i] : []));
const headings = new Set();
const blocks = starts.map((start, n) => {
  const block = lines.slice(start, n + 1 < starts.length ? starts[n + 1] - 1 : undefined).map(({ text }) => text);
  // The next monster's heading, or its family's such as "Angels", stands between two blocks.
  const next = lines[starts[n + 1] - 1]?.text ?? '';
  const isHeading = (line, before) => /^[A-Z][^.:]*$/.test(line) && (/[.)]$/.test(before) || next.startsWith(line.replace(/s$/, '')));
  while (isHeading(block.at(-1), block.at(-2))) headings.add(block.pop());
  return `== ${lines[start - 1].text}, page ${lines[start - 1].page}\n${block.join('\n')}\n`;
});
writeFileSync(fileURLToPath(new URL('./srd-monsters.txt', import.meta.url)), `${HEADER}\n${blocks.join('\n')}`);
console.log(`${blocks.length} stat blocks. Headings left out: ${[...headings].join(', ')}.`);
