// PreToolUse hook for headless Claude: exit code 2 blocks any tool not passed as an argument.
// It holds even if the user's own settings allow more. Any failure blocks too.
try {
  let input = '';
  for await (const chunk of process.stdin) input += String(chunk);
  const { tool_name: name } = JSON.parse(input) as { tool_name?: string };
  if (!name || !process.argv.slice(2).includes(name)) {
    console.error(`ai-bridge: ${name ?? 'unknown tool'} is not on the read-only list`);
    process.exit(2);
  }
} catch {
  console.error('ai-bridge: could not check this tool, so it is blocked');
  process.exit(2);
}
export {};
