// The connection for AI tools: an MCP server that Claude desktop, Antigravity and other tools start
// on this computer. It speaks over standard input and output, and never uses the network. See
// README.md in this folder for how to connect it.
//
//   node mcp/server.js            what the AI tool starts
//   node mcp/server.js --config   prints the entry that Antigravity needs, with the right paths
//
//   ARBANIS_FOLDER    a folder of the simulator to take the content and saved fights from, and to
//                     keep the results in, instead of the one that this file is in
//   ARBANIS_RESULTS   where to keep the results when no such folder is given

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv.includes('--config')) {
  const entry = { command: process.execPath, args: [fileURLToPath(import.meta.url)] };
  console.log(JSON.stringify({ mcpServers: { 'arbanis-combat-simulator': entry } }, null, 2));
} else {
  await serve();
}

async function serve() {
  const [{ McpServer }, { serveStdio }, z, { createTools, INSTRUCTIONS }] = await Promise.all([
    import('@modelcontextprotocol/server'), import('@modelcontextprotocol/server/stdio'), import('zod'), import('./tools.js'),
  ]).catch((error) => {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    throw new Error('The connection isn\'t installed yet. Run "npm run mcp:install" in the simulator\'s folder.', { cause: error });
  });
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const folder = given('ARBANIS_FOLDER');
  const { tools, close } = createTools({ contentRoot: folder, root: folder ? join(folder, 'results') : given('ARBANIS_RESULTS') });

  serveStdio(() => {
    const server = new McpServer({ name: 'arbanis-combat-simulator', title: 'Arbanis Combat Simulator', version }, { instructions: INSTRUCTIONS });
    for (const [name, { title, description, input, annotations, act }] of Object.entries(tools)) {
      server.registerTool(name, { title, description, inputSchema: z.strictObject(input), annotations }, async (args) => {
        try {
          return { content: [{ type: 'text', text: await act(args) }] };
        } catch (error) {
          // The messages are written for people, so the AI tool can pass them on.
          return { content: [{ type: 'text', text: error.message }], isError: true };
        }
      });
    }
    return server;
  });

  // The AI tool was closed. A run that is still going on would keep the computer busy for nothing.
  process.stdin.once('close', () => close().finally(() => process.exit()));
}

/** A setting from the AI tool. Claude desktop may leave the name of an empty one in its place. */
function given(name) {
  const value = process.env[name]?.trim();
  return value && !value.includes('${') ? value : undefined;
}
