# SurfStick

A file explorer, web browser and game launcher for Windows that you run entirely with a controller. Made for Xbox mode.

![The SurfStick home screen](docs/home.png)

## What it does

- **Home:** unfinished videos, recent games and files, favorite websites and folders
- **Files:** copy, move, drag and drop, rename, undo, search, zip and unzip, network folders, and a built-in video, music, picture and text viewer
- **Browser:** tabs, private tabs, ad blocking, downloads, an on-screen keyboard and full-screen video controls
- **Games:** your Steam, Xbox and Epic games and your apps, as tiles
- **Tools:** Recycle Bin, duplicate finder, disk space view and safe USB eject
- **Updates:** tells you when there's a new version, and installs it if you choose Update
- **Looks:** colors, your own background, and Xbox or PlayStation button pictures

## Download

Get the newest zip from the [Releases page](https://github.com/kb0106xbox1-rgb/SurfStick/releases), extract the whole folder and open `SurfStick.exe`.

From version 1.1.0 on, SurfStick looks on that page for new versions when it opens. You can turn that off in Settings.

## Build it yourself

You need Windows 11 (64-bit) and [Node.js](https://nodejs.org). In this folder:

```
npm install
npm start
```

To make a standalone app, run `npm run package`. It lands in `dist/SurfStick-win32-x64`; keep that whole folder together and start `SurfStick.exe`.

`npm test` drives the real app with a simulated controller. Most tests work in throwaway folders, but the undo test puts its own files in the real Recycle Bin and takes them out again, and the ad blocking test needs the internet.

## Controls

| Button | Files | Browser |
|---|---|---|
| A / B | Open / up a folder | Click / back |
| X / Y | Actions / select, or drop what you're moving | Actions / search or address |
| LB, RB | Page up, down | Switch tab |
| LT, RT | First, last item | Zoom out, in |
| Left stick | Move | Cursor |
| Right stick | Move | Scroll |
| D-pad | Move | Jump between links |
| L3 | Undo | Tabs |
| R3 | Search | Hide or show the toolbar |
| View | Next page: Home, Files, Browser, Games | Same |
| Menu | App menu, with Settings | Same |

With a mouse and keyboard, Files works like File Explorer: drag and drop, Ctrl or Shift to select, Ctrl+C, X, V, A, Z and F, Delete, F2, and Alt with the arrow keys.

The bottom of the screen always shows what the buttons do right now.

## Credits

Link jumping and the hand pointer are adapted from [JoyChromium](https://github.com/lippdev/joychromium) (MIT). See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## License

[MIT](LICENSE). The parts made by others keep their own licenses, listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
