// `pnpm providers:gate`: fails when a staging or production providers config enables an LLM
// provider whose processor register row is missing or incomplete, or a hosted provider whose
// fixtures are not recorded (S-13, PRV-04). The same
// check runs in the CI test step (provider-gate.test.ts).
import { fileURLToPath } from 'node:url';
import { checkRepoProviderGate } from './provider-gate';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const findings = await checkRepoProviderGate(repoRoot);
for (const f of findings) {
  console.error(`${f.profile}: ${f.provider}: ${f.problem}`);
}
if (findings.length > 0) {
  console.error(
    `providers:gate: ${findings.length} problem(s). Complete the row in docs/privacy-requirements.md section 3 (and re-record the fixtures of a hosted provider) or disable the provider.`,
  );
  process.exitCode = 1;
} else {
  console.log(
    'providers:gate: every provider enabled in a release profile has a complete processor register row and, if hosted, recorded fixtures',
  );
}
