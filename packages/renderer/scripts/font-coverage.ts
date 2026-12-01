// Font coverage check (S-15, PDF-04).
//   pnpm --filter @picto/renderer fonts:coverage          check fonts/ is up to date
//   pnpm --filter @picto/renderer fonts:coverage --write  copy fonts and licences, regenerate coverage.md
import { fontCandidate } from '../src/fonts/manifest.js';
import { checkFontsDir, COVERAGE_FILE, WRITE_COMMAND, writeFontsDir } from '../src/fonts/report.js';

if (process.argv.includes('--write')) {
  const { pick } = await writeFontsDir();
  console.log(`Wrote ${COVERAGE_FILE}`);
  console.log(
    `Default font: ${fontCandidate(pick.defaultId).family}; fallback: ${fontCandidate(pick.fallbackId).family}`,
  );
} else {
  const problems = await checkFontsDir();
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    console.error(`Run \`${WRITE_COMMAND}\` and commit the result.`);
    process.exit(1);
  }
  console.log('fonts/ is up to date with the pinned packages and CLDR data.');
}
