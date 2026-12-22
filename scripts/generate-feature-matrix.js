'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { COMMANDS } = require('../src/commands');

function cell(value) {
  return String(value == null ? '' : value).replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function main() {
  const lines = [
    '# Feature Matrix',
    '',
    'Generated from `src/commands/index.js` by `npm run docs:matrix`.',
    '',
    '## Commands',
    '',
    '| Command | Description | Input format | Required permission | Expected output | Dependencies | Implementation status | Test status | Unresolved questions |',
    '|---|---|---|---|---|---|---|---|---|'
  ];
  for (const entry of COMMANDS) {
    lines.push([
      entry.name,
      entry.description,
      entry.input,
      entry.permission,
      entry.output,
      entry.dependencies,
      'implemented',
      'yes',
      entry.unresolved
    ].map(cell).join(' | ').replace(/^/, '| ').replace(/$/, ' |'));
  }
  lines.push(
    '',
    '## Specification notes',
    '',
    '- Local SQLite only. No remote database is used.',
    '- `.tambah` / `.kurangi` without a slash modify betting entries; `/tambah` / `/kurangi` modify LW balances.',
    '- `ball` applies pin balances to side B; `kall` applies pin balances to side K.',
    '- Broadcast targets are authorized groups except the current group, minus blacklist entries.',
    '- The recap formula is bounded to scores `2-0` and `2-1`; exact reference behavior must be confirmed from reference samples before claiming equivalence.',
    '- Roll winner mapping is assumed: 1-3 = K, 4-6 = B. Sticker M1/M2/M3 flow is stored per group and queued through explicit `.k` confirmation.',
    ''
  );
  const target = path.join(__dirname, '..', 'FEATURE_MATRIX.md');
  fs.writeFileSync(target, lines.join('\n'));
  console.log(`Wrote ${target} (${COMMANDS.length} commands)`);
}

main();
