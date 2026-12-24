import './physics.test.js';
import './rules.test.js';
import './collisions.test.js';
import './movement.test.js';
import './bot.test.js';
import './augments.test.js';
import './kick.test.js';
import './barriers.test.js';
import './maps.test.js';
import './league.test.js';
import './sound.test.js';
import './tournament.test.js';
import './tournament-host.test.js';
import { runAll } from './harness.js';

const results = await runAll();
let failed = 0;

for (const result of results) {
  if (result.pass) {
    console.log(`ok   ${result.name}`);
  } else {
    failed += 1;
    console.log(`FAIL ${result.name}`);
    for (const line of String(result.error).split('\n')) {
      console.log(`     ${line}`);
    }
  }
}

console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed === 0 ? 0 : 1);
