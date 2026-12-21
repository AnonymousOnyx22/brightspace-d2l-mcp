# AI Agent Installation Guide for Brightspace D2L MCP (`brightspace-d2l-mcp`)

Follow these steps to install and connect the free, read-only D2L Brightspace MCP server for the user.

## 1. Check Node.js 20+
```bash
node -v
```
If Node.js is missing or below v20, ask the user to install Node.js 20+ from https://nodejs.org/.

## 2. Run one-command setup
If the user mentioned a supported school (for example Purdue, Waterloo, McGill, SUNY, CUNY, Western, Ottawa, TMU, Carleton, Memorial, TU Delft, Leiden, Utrecht, NYU, Vanderbilt, or Arizona), pass its flag directly:

```bash
npx -y brightspace-d2l-mcp@latest setup --purdue
```

Otherwise run interactive setup:

```bash
npx -y brightspace-d2l-mcp@latest setup
```

- A normal browser window opens so the user signs in with their school's SSO (Microsoft, Duo, Okta, Shibboleth, etc.).
- **Never ask the user for their Brightspace password.** This server never stores passwords; it only keeps the local browser session.
- Setup automatically detects and configures Claude Desktop, Claude Code, Cursor, Windsurf, and VS Code.

## 3. Manual MCP config (if needed)
```json
{
  "mcpServers": {
    "brightspace": {
      "command": "npx",
      "args": ["-y", "brightspace-d2l-mcp@latest"]
    }
  }
}
```

## 4. Verify
Restart the AI app and ask: *"What should I work on right now?"*
