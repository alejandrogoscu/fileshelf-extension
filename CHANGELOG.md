# Changelog

## 1.2.0

- With **Show Hidden Items**, everything inside a hidden or filtered folder now appears dimmed like the folder. **Show Again** (or **Always Show**) on any of it brings the whole folder back; what a filter leaves out on its own stays filtered.

## 1.1.0

- Select several items on the shelf (Cmd/Ctrl+click or Shift+click) and hide, show, color or remove them all at once from the context menu.

## 1.0.2

- Colors are now exactly the ones their names say, in any theme. Before, some followed your theme and looked different (for example, yellow could show as cyan). They show right after installing, without reloading the window.

## 1.0.1

- Fix: colors did not show until the window was reloaded after installing the extension. They now use VS Code's built-in theme colors and work right away.

## 1.0.0

First public release.

- A **FileShelf** view in the Activity Bar showing the folders and files you add from the Explorer (**Add to FileShelf**). Folders show their live content; files open with one click. Adding a folder takes in the shelf items inside it, so nothing shows twice.
- Hide files and folders from the shelf, and show them again (**Show Hidden Items**, **Show Again**).
- **Hide All With This Name** filters a name in the whole project. **Show Hidden Items** also shows filtered items, and **Always Show** keeps one visible despite the filter.
- Color folder names (and files on the shelf) with eight theme-aware colors, inherited by everything inside a folder. Colors never show outside FileShelf.
- `fileShelf.exclude` setting to hide some files in every project (they show dimmed with **Show Hidden Items**, and **Always Show** keeps one visible). `files.exclude` is respected too: what it leaves out never shows.
- The shelf lives in `.vscode/fileshelf.json`, which you can edit by hand: comments and formatting are kept.
- Renames made in VS Code keep their colors and hidden items. Folders that are open stay open after a reload.
- Multi-root workspaces: one shelf per folder.
- English and Spanish.
