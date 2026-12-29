# Lexful Editor

A VS Code extension for working with [Lexful](https://lexful.ai) documents. It lists them by organization and opens them with VS Code's Markdown preview beside them, plus markdownlint warnings.

This is an unofficial project and isn't affiliated with Lexful.

## Search

Click the search icon at the top of the Lexful sidebar, or press <kbd>Cmd</kbd>+<kbd>K</kbd> then <kbd>L</kbd> (<kbd>Ctrl</kbd>+<kbd>K</kbd> then <kbd>L</kbd> on Windows and Linux). Type words from the document's name, its organization or both, in any order. It doesn't search inside documents.

## Fixing Markdown problems

Put the cursor on an underlined problem and press <kbd>Cmd</kbd>+<kbd>.</kbd> (<kbd>Ctrl</kbd>+<kbd>.</kbd> on Windows and Linux), or run **Lexful: Fix All Supported Markdown Problems**. Fixes change the text in the editor, so you can review or undo them before saving. Some problems, such as missing image descriptions, can only be fixed by hand.

The markdownlint extension's own commands don't work on Lexful documents.

## Check many documents at once

Click the checklist icon at the top of the sidebar, or on an organization, to run markdownlint on every document in it. Problems appear in VS Code's Problems panel, and clicking one opens the document at that line. This only reads documents and never changes them.

If one rule causes most of the noise, turn it off in `RULES` in `src/linter.ts`.

## Links between documents

Links that Lexful's web editor makes to other documents work here too: <kbd>Cmd</kbd>+click them in the editor, or click them in the preview. The first time you use one, VS Code may ask if the extension can open it. Links to anything other than a document open in your browser.

## Archiving

Click the trash can on a document in the sidebar to archive it, like the trash can in Lexful's web version. It asks first, and you can undo it right after. To bring a document back later, choose **Restore Archived Document** from the `...` menu at the top of the sidebar. This extension can't permanently delete anything.

## Saving

**Saving a document updates it in Lexful right away.** You'll only be stopped if:

- someone else changed the document after you opened it
- you're about to save an empty document over one that had content
- auto-save tried to save it, because unfinished edits shouldn't go live

In each case your edits stay in the editor. VS Code settings that change files as they save, such as format on save, apply here too.

## Install it

1. Download the `.vsix` file from the [latest release](https://github.com/jorduino/LexfulEditorVSCode/releases/latest).
2. In VS Code, open the Extensions view, click `...` at the top and choose **Install from VSIX**. Pick the file you downloaded.
3. Click the Lexful icon in the activity bar, then **Sign In**. You'll need your account ID and your own API key ID and secret from Lexful.

After that, the extension checks GitHub once a day and offers new versions. It only installs one if you click **Update**. You can also run **Lexful: Check for Updates**, or turn the daily check off with the `lexful.checkForUpdates` setting.

## Publish a new version

1. Change the version with `npm version patch --no-git-tag-version` (or `minor` for something new).
2. Commit and push to `main`.

GitHub then tests it, builds the `.vsix` and publishes a release. If the version hasn't changed, it only runs the tests.

## Run it from the source

You need [Node.js](https://nodejs.org) 22 or newer and VS Code 1.100 or newer.

1. Run `npm install`.
2. Open this folder in VS Code and press <kbd>F5</kbd>. A second window opens with the extension loaded.
3. In that window, click the Lexful icon in the activity bar, then **Sign In**.

You'll need your account ID and an API key ID and secret from Lexful.

If VS Code says it can't find `dist/extension.js`, the build didn't run. Run `npm install` and then `npm run build`, and look for an error in either one.

If a request to Lexful fails or hangs, open **View > Output** in the second window and choose **Lexful** from the list. It never includes your key or document text.

## Credentials

VS Code keeps your API key in its own secret storage, not in this folder, so there's nothing to commit by accident. **Lexful: Sign Out** removes it.

This repository is public. Don't add API keys, real client documents or real organization names, including in tests and screenshots.

## Where to change things

| To change | Look in |
| --- | --- |
| Buttons, menus, commands and settings | `package.json`, under `contributes` |
| What the sidebar shows, and its icons | `src/documentTree.ts` |
| How documents are grouped and sorted | `src/groupByOrganization.ts` |
| How search matches and ranks documents | `src/searchDocuments.ts` |
| What happens when you click a document | `openDocument` in `src/extension.ts` |
| Which markdownlint rules run | `RULES` in `src/linter.ts` |
| Links between documents | `src/lexfulLinks.ts` |
| Archiving and restoring | `src/archive.ts` |
| Update checks | `src/updater.ts` |
| Fixes for Markdown problems | `src/markdownFixes.ts` |
| Checking many documents at once | `src/documentCheck.ts` |
| Requests to Lexful | `src/lexfulApi.ts` |
| Sign-in prompts and key storage | `src/session.ts` |
| How VS Code reads and saves documents | `src/lexfulFileSystem.ts` |
| How images get into the preview | `src/previewImages.ts` |
| When a save stops to ask | `src/saveCheck.ts` |

## Commands

| Command | What it does |
| --- | --- |
| `npm run check` | Looks for type errors |
| `npm test` | Runs the tests against a pretend Lexful |
| `npm run package` | Builds the `.vsix` file on your own computer |
