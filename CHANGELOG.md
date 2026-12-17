# Changelog

## 0.0.1

First version.

- A **FileShelf** view in the Activity Bar showing the folders you add from the Explorer (**Add to FileShelf**), with their live content.
- Hide files and folders from the shelf, and show them again (**Show Hidden Items**, **Show Again**).
- Color folder names with eight theme-aware colors, inherited by everything inside. Colors never show outside FileShelf.
- `fileShelf.exclude` setting to never show some files in any project; `files.exclude` is respected too.
- The shelf lives in `.vscode/fileshelf.json`, which you can edit by hand: comments and formatting are kept.
- Renames made in VS Code keep their colors and hidden items. Folders that are open stay open after a reload.
- Multi-root workspaces: one shelf per folder.
- English and Spanish.
