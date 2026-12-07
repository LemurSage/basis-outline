# Ask Basis

A chat assistant in Outline's right-hand sheet that answers from the wiki,
as the person asking (it can only read what they can open).

Everything lives in this folder, plus:

- `server/migrations/20261208000000-create-ask-basis.js` – the plugin's tables.
- `app/components/Sidebar/App.tsx` – one line that adds the sidebar link.
- `app/components/Layout.tsx` – three lines that show the sheet in the
  right-hand panel while it is open.

Those two edits are the only places a sync with upstream Outline can conflict.

## Settings (environment variables)

| Variable                    | Default             | Purpose                                                    |
| --------------------------- | ------------------- | ---------------------------------------------------------- |
| `ANTHROPIC_API_KEY`         | –                   | Claude API key. Without it the sheet says it isn't set up. |
| `ASK_BASIS_MODEL`           | `claude-haiku-5-5`  | Everyday answers                                           |
| `ASK_BASIS_DETAILED_MODEL`  | `claude-sonnet-5-5` | "Give detailed answer" and article suggestions             |
| `ASK_BASIS_TITLE_MODEL`     | `claude-haiku-5-5`  | Names a chat after its first question                      |
| `ASK_BASIS_WEB_SEARCH`      | `true`              | Shows the web search button                                |
| `ASK_BASIS_INSIGHTS_EMAILS` | –                   | Comma separated emails allowed to open Insights            |

## Moving data from the old standalone app

```
OLD_DATABASE_URL=… DATABASE_URL=… node plugins/askbasis/scripts/import-basis-chat.mjs --dry-run
```

Drop `--dry-run` to copy. It only reads the old database and can be re-run.

## Tests

`yarn vitest run plugins/askbasis`
