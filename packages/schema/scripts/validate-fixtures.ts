// pnpm schema:validate: every example must validate, every invalid fixture must be rejected.
import { checkFixtures } from '../src/fixtures.js';

const results = await checkFixtures();
for (const { group, file, passed, result } of results) {
  const status =
    group === 'examples'
      ? passed
        ? 'valid               '
        : 'INVALID             '
      : passed
        ? 'rejected as expected'
        : 'WRONGLY ACCEPTED    ';
  console.log(`${status}  ${group}/${file}`);
  if (!result.ok && !passed) {
    for (const issue of result.issues) console.log(`    ${issue.path} ${issue.message}`);
  }
}

const examples = results.filter((r) => r.group === 'examples');
const invalid = results.filter((r) => r.group === 'invalid');
const failed = results.filter((r) => !r.passed);
console.log(
  `\n${examples.length} examples, ${invalid.length} invalid fixtures, ${failed.length} failures`,
);
if (examples.length === 0 || invalid.length === 0 || failed.length > 0) process.exit(1);
