// Placeholder for root scripts owned by later backlog stories.
// Usage: node scripts/not-implemented.mjs <script> <story>
const [script = 'script', story = 'S-xx'] = process.argv.slice(2);
console.log(`${script}: not implemented yet (story ${story})`);
