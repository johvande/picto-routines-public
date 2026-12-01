// `pnpm eval`: entry point of the eval runner (docs/evals.md section 5).
//   pnpm eval --suite retrieval [--locale nl-BE] [--embedder fake|self-hosted] [--report <file>]
// `--embedder self-hosted` reads PICTO_EMBEDDINGS_BASE_URL and PICTO_EMBEDDINGS_MODEL (run it
// through infra/scripts/stack-env.ts for the dev stack). Prints metrics only.
import { writeFile } from 'node:fs/promises';
import { EVAL_NOT_IMPLEMENTED, parseEvalArgs } from './args';
import { formatRetrievalReport, runRetrievalEval } from './retrieval';

try {
  const args = parseEvalArgs(process.argv.slice(2));
  if (args.kind === 'not-implemented') {
    console.log(EVAL_NOT_IMPLEMENTED);
  } else {
    const report = await runRetrievalEval(args);
    console.log(formatRetrievalReport(report));
    if (args.report) {
      await writeFile(args.report, `${JSON.stringify(report, null, 2)}\n`);
      console.log(`Report written to ${args.report}`);
    }
  }
} catch (error) {
  console.error(
    `eval: failed: ${error instanceof Error ? `${error.name}: ${error.message}` : 'error'}`,
  );
  process.exitCode = 1;
}
