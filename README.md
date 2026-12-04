# Colunas fixas

Read long notes like a book: reading view is laid out in columns as tall as the pane. Text fills the left column, then the next ones, and continues on the "screen" below, so scrolling one pane height moves you to a fresh set of columns.

![Reading view in two columns](docs/screenshot.png)

## Features

- Screen-height columns in reading view (live preview and source mode are not affected).
- The layout stays put while you scroll (see [How it works](#how-it-works)).
- The note becomes a sequence of pages, each exactly one screen of columns, starting at the top of the note. Scrolling is locked to pages: the mouse wheel, touch swipes, arrow keys, Page Up/Page Down and space move one page at a time, and dragging the scrollbar or following a link lands on a whole page.
- Vim-style navigation: <kbd>j</kbd> goes to the next page and <kbd>k</kbd> to the previous one.
- Page numbers in the bottom margin of each page, and the current page in the status bar ("Page 3 / 12"). Click it, or run **Colunas fixas: Go to page…**, to jump to a page by number.
- The last page read in each file is remembered and reopened next time, even if the window size or the number of columns changed in between (the plugin goes back to the same passage of text).
- Resizing the window or a pane does not reflow the note on every frame: the current layout stays on screen while you resize, and the note is laid out once, at the same passage, when the size stops changing.
- Bullet lists keep their bullets in every column. Headings are kept with the paragraph that follows them; images, code blocks and tables are never split between columns, and images taller than a column are scaled down to fit.
- **Settings → Colunas fixas**: lock to pages (j and k keep working when it is off), page numbers, column layout (a fixed number of columns, 1–6, or a fixed column width, so the number of columns follows the pane width), column gap and vertical margin.
- Command **Colunas fixas: Toggle columns in reading view**, to switch the layout on and off without disabling the plugin.

## Requirements

The layout relies on the CSS properties `column-height` and `column-wrap`, available since Chromium 145. Obsidian's Chromium version comes from the **installer**, not from the app update, so an old installation may not support them even on a recent Obsidian version. In that case the plugin shows a notice and does nothing; download the latest installer from [obsidian.md](https://obsidian.md/download) to fix it.

On mobile, it works only where the system web view supports these properties (recent Android WebView; not iOS at the time of writing).

## How it works

Obsidian's reading view only renders the sections near the visible area and swaps them while you scroll. With columns, each swap reflows the whole page and the text jumps around. The plugin makes the reading view renderer pre-render the entire note, so the layout is computed once.

This uses two fields of Obsidian's internal renderer (`renderExtra` and `renderExtraMinPx`), which are not part of the public API. The plugin checks that they exist before touching them, stores their original values and restores them when the layout is switched off or the plugin is disabled. If a future Obsidian version changes these internals, the columns still work but may reflow while scrolling.

Rendering the entire note at once can be slow for very long notes.

## Installation

From Obsidian: **Settings → Community plugins → Browse**, search for "Colunas fixas".

Manually: download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/rillmind/obsidian-colunas-fixas/releases/latest) into `<vault>/.obsidian/plugins/colunas-fixas/`, reload Obsidian and enable the plugin.

## Development

```sh
npm install
npm run dev     # rebuilds main.js on change
npm run build   # type check + production build
npm run lint
```

To release, run `npm version <patch|minor|major>` (updates `manifest.json` and `versions.json`) and push the tag; the release workflow builds the plugin and creates a draft release.

## License

[MIT](LICENSE)
