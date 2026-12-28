# Progressive Web App

> cryptocurrency.cv can be installed as an app. It keeps recently read pages for offline use.

## Install

- **Chrome or Edge on a computer:** open [cryptocurrency.cv](https://cryptocurrency.cv) and select the install icon in the address bar.
- **iPhone and iPad:** open the site in Safari, tap Share, then **Add to Home Screen**.
- **Android:** open the site in Chrome, then menu, **Install app**.

The app has shortcuts to the latest, breaking and Bitcoin news, and accepts links shared from other apps.

## Offline

The service worker ([`public/sw.js`](https://github.com/nirholas/cryptocurrency.cv/blob/main/public/sw.js)) keeps what you have opened:

| Content | Rule | Kept for |
| ------- | ---- | -------- |
| API answers | Network first, saved copy when offline | 5 minutes |
| Styles, scripts, fonts | Saved copy first | 7 days |
| Images | Saved copy first | 30 days |
| Pages | Network first, then the saved copy or an offline page | 24 hours |

## Keyboard shortcuts

| Keys | Action |
| ---- | ------ |
| `Ctrl` or `Cmd` + `K`, or `/` | Search |
| `j`, `k` | Scroll down, up |
| `r` | Refresh |
| `t` | Change theme |
| `g` then `h`, `m`, `d`, `s`, `a`, `b`, `p`, `c` or `l` | Go to a page |
| `?` | Show every shortcut |
| `Esc` | Close |

More: [User Guide](../USER-GUIDE.md).
