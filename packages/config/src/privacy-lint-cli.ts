// `pnpm privacy:lint`: prints diagnosis-like column or field names (DM-04) and fails when
// there is any. The same check runs in the CI test step (privacy-lint.test.ts).
import { fileURLToPath } from 'node:url';
import { lintRepo } from './privacy-lint';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const findings = await lintRepo(repoRoot);
for (const f of findings) {
  console.error(`${f.file}:${f.line} ${f.name} (matches "${f.term}")`);
}
if (findings.length > 0) {
  console.error(
    `privacy:lint: ${findings.length} diagnosis-like name(s). No diagnosis, condition or health field may exist (DM-04).`,
  );
  process.exitCode = 1;
} else {
  console.log('privacy:lint: no diagnosis-like column or field names');
}
