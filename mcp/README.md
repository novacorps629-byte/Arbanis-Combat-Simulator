# The connection for AI tools

With this, Claude desktop, Antigravity or another tool that speaks MCP can play your saved fights and answer questions about them. It runs on your own computer and needs no internet of its own. The AI tool sees what the tools below answer: names, numbers and logs of fights, Allen's own characters and creatures included. There is an installer without those.

| Tool | What it does |
| --- | --- |
| `list_saved` | The saved fights and days. Also results, tactics profiles, maps, creatures and spells |
| `run_fight` | Plays one many times, with changes for that run if wanted |
| `check_run` | The result of a long run, how far it is, or stopping it |
| `ask_result` | One question about a result, without playing again |
| `read_fight` | The log of one fight, with every roll |
| `compare_results` | Which of two results was won more often, and whether that could be chance |

They run the same commands as `sim` does, so they give the same answers. Making a new fight in words (`sim fight`) isn't among them.

AI tools stop waiting for an answer after a few minutes. So a run that takes longer than 45 seconds goes on by itself, and `check_run` gives the rest. One run goes on at a time, and it ends when the AI tool is closed.

## Claude desktop

1. Get the installer, a file that ends in `.mcpb`. To make it yourself, see below.
2. Double-click it, or in Claude desktop choose Settings, Extensions, Advanced settings, Install Extension.
3. Look at what it says and choose Install. Leave "Simulator folder" empty.
4. In a new chat, ask: "Run fight one 20 times and tell me who did the most damage."

Nothing else has to be installed. The results are kept in `Arbanis Simulator\results` in your user folder, and stay there when the extension is updated or removed.

The installer holds the fights as they were when it was made. To use the saved fights and results of your own copy of the simulator, choose that folder as "Simulator folder" in the extension's settings. To update the extension, install a newer file.

## Antigravity

Antigravity uses a copy of this repository on your computer, with [Node.js](https://nodejs.org) 22 or later.

1. In the repository's folder, once and after each update:

   ```
   npm run engine:install
   npm run engine:build
   npm run mcp:install
   ```

2. Run `node mcp/server.js --config`. It prints the entry with the right paths for this computer.
3. In Antigravity, open Plugins, Installed, and choose Copy Config File Path at MCP Servers. The file is `.gemini\config\mcp_config.json` in your user folder. Open it and paste the entry. If other servers are in it already, add only the part `"arbanis-combat-simulator": { ... }` inside their `"mcpServers"`.
4. Restart the server from the menu (⋮) beside it, or restart Antigravity.
5. Ask the same question as above. Antigravity asks before it uses a tool, so say yes.

The results are in `results` in the repository's folder, the same as those of `sim`. To share them with Claude desktop, choose the repository's folder as "Simulator folder" there.

Other AI tools that start MCP servers take the same entry.

## Making the installer

After the three commands above:

```
npm run mcp:pack
npm run mcp:pack -- --srd-only
```

The file is put in `mcp/dist`. The second one leaves out `content/arbanis`, the playtest fights and the party's tactics, for a tool that shouldn't read them. It has one saved fight, `four-heroes-against-two-trolls`, and keeps its results in a folder of its own. The simulator's program code is the same in both.

## Working on it

`server.js` starts the connection, `tools.js` has the tools, `pack.js` makes the installer and `zip.js` writes it. `npm run test:mcp` tests all of it, the unpacked installers too. The only packages are the official MCP library and zod, which it needs, with exact versions in `package-lock.json`.
