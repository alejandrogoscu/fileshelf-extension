# FileShelf

A virtual, filtered and colored view of the folders and files you pick, without touching your files.

The Explorer shows everything: every config file, every generated folder, every scratch file. In a large project, the few folders and files you actually work in get lost in the noise. FileShelf gives them their own panel. It shows only the folders and files you put on the shelf, leaves out what you never want to see, and colors names so you can find things at a glance.

FileShelf only changes what you see. Your files stay exactly where they are.

<p align="center">
  <img src="media/screenshots/overview-1.png" alt="The VS Code Explorer showing the whole project" width="49%">
  <img src="media/screenshots/overview-2.png" alt="The FileShelf view: a few colored folders instead of the whole project" width="49%">
</p>

## Getting started

1. Open the **FileShelf** view in the Activity Bar.
2. In the Explorer, right-click a folder or a file and choose **Add to FileShelf**. The shelf holds both: whole folders, and single files without the folder around them. You can add as many as you like, from anywhere in the project.
3. A folder appears on the shelf with its current content: files created, deleted or renamed on disk show up on their own. A file appears on its own, one click away from the editor.
![Right-click a folder or file in the Explorer and choose Add to FileShelf](media/screenshots/add-to-fileshelf.png)

4. Adding a folder takes in the files and folders inside it that were already on the shelf: they now show only inside it, and removing the folder removes them too. Adding something that is already inside a folder on the shelf just reveals it there.

## Organizing the shelf

Right-click an item on the shelf, or select several with Cmd/Ctrl+click or Shift+click and right-click one of them to act on all of them at once. With several items selected, the menu shows only what applies to every one of them.

- **Color…** (folders, and files on the shelf): pick one of eight colors, or **No color**. Everything inside a folder inherits its color, unless a subfolder has a color of its own.
- **Hide** (files and folders): hides the item from the shelf. Hiding a folder hides everything inside it. Nothing is deleted.
- **Hide All With This Name** (files and folders): hides every file or folder with that exact name in this project, such as every `__init__.py`. It adds the pattern `**/__init__.py` to the `exclude` list of the shelf file.
- **Remove from FileShelf** (shelf entries): takes the folder or file off the shelf. Its colors and hidden items are kept, in case you add it again.

![A shelf with colored folders and some items hidden](media/screenshots/colors-and-hide.png)

To get a hidden item back, click the eye button in the view title (**Show Hidden Items**). Hidden items appear dimmed and marked *hidden*; right-click one and choose **Show Again**.

Everything inside a hidden folder appears dimmed too, without its color. **Show Again** on any of it brings the whole folder back; items you had hidden one by one stay hidden. Folders left out by a filter work the same way, with **Always Show**. Anything inside that a filter leaves out on its own stays filtered.

The eye button also shows what your filters leave out, dimmed and marked *filtered*. Right-click a filtered item and choose:

- **Always Show**: this item shows from now on, even though a filter matches it. Undo it with **Stop Always Showing**.
- **Stop Hiding All With This Name**: removes the name pattern that **Hide All With This Name** added. Patterns you wrote by hand, and those in `fileShelf.exclude`, are left alone.

![Show Hidden Items: hidden and filtered items appear dimmed](media/screenshots/show-hidden.png)

Items left out by `files.exclude` never show on the shelf.

Colors look the same in every theme, and they only show in the FileShelf view: the Explorer and the editor tabs look exactly as before.

## Settings

| Setting | Description |
|---|---|
| `fileShelf.exclude` | Glob patterns, relative to the workspace folder, for files and folders that FileShelf hides. They show dimmed with **Show Hidden Items**, and **Always Show** keeps one visible. Set it in your user settings to apply it to every project. |

FileShelf also respects `files.exclude`.

```json
"fileShelf.exclude": ["**/__init__.py", "**/__pycache__"]
```

## The shelf file

Each workspace folder keeps its shelf in `.vscode/fileshelf.json`. FileShelf writes it for you, but you can also edit it by hand: comments and formatting are preserved when FileShelf changes it. Use **Open fileshelf.json** from the `…` menu of the view or from the Command Palette.

```jsonc
{
  "version": 1,
  // Hidden on this project's shelf (on top of fileShelf.exclude); Show Hidden Items shows them dimmed.
  "exclude": ["**/*.test.py"],
  "entries": ["src/app/pipeline", "src/app/settings.py"],
  "hidden": [
    "src/app/pipeline/raw",
    "src/app/pipeline/sources/wikidata/fetch.py"
  ],
  // Shown although a filter matches them.
  "shown": ["src/app/pipeline/staging/__init__.py"],
  "colors": {
    "src/app/pipeline": "blue",
    "src/app/pipeline/staging": "green",
    "src/app/pipeline/sources": "purple"
  }
}
```

- Paths are relative to the workspace folder and use `/`.
- Colors: `red`, `orange`, `yellow`, `green`, `cyan`, `blue`, `purple`, `pink`.
- If the file is not valid, the shelf shows an error item; click it to open the file. FileShelf will not change the file until it is valid again, nor while it has unsaved changes.
- In a multi-root workspace, each folder has its own shelf file and the panel shows them all.

Whether to commit `.vscode/fileshelf.json` is up to you: commit it to share the shelf with your team, or ignore it to keep it personal.

## What FileShelf does not do

- **It never touches your files.** It does not create, rename, move or delete anything. The only file it writes is `.vscode/fileshelf.json`.
- **It follows renames made in VS Code** (Explorer, F2, refactorings), keeping colors and hidden items. Renames made elsewhere, such as in a terminal or by `git checkout`, are not detected: an entry whose folder or file is gone shows as "not found". Remove it and add it again, or fix the path in `fileshelf.json`. Moves between the folders of a multi-root workspace are not followed either: the entry shows as "not found".
- **It does not change the Explorer.** Colors and hidden items exist only in the FileShelf view.

## Languages

FileShelf follows the display language of VS Code. It is available in English and Spanish.
