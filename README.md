# PoE Lite Overlay

Lightweight, standalone price checker for **Path of Exile 1 and 2**. No ads, about 60–80 MB of RAM.
เช็คราคาไอเทม Path of Exile 1 และ 2 แบบเบาๆ ทำงานได้ด้วยตัวเอง ไม่มีโฆษณา ใช้ RAM ประมาณ 60–80 MB

[ภาษาไทย](#ภาษาไทย) · [English](#english) · [Development](#development)

---

## ภาษาไทย

### ติดตั้ง
1. ดาวน์โหลด `PoE-Lite-Overlay_x.y.z_x64-setup.exe` จากหน้า [Releases](https://github.com/zyser007/poe-lite-overlay/releases/latest)
2. เปิดไฟล์ติดตั้ง ถ้า Windows ขึ้น **"Windows protected your PC"** ให้กด **More info → Run anyway**
   (ขึ้นเพราะโปรแกรมไม่ได้ซื้อใบรับรอง code signing ไม่ใช่ไวรัส ซอร์สโค้ดทั้งหมดอยู่ใน repo นี้)
3. ตั้งเกมเป็น **Windowed Fullscreen** หรือ Windowed (overlay ทับโหมด Exclusive Fullscreen ไม่ได้)

### ใช้งาน
- ชี้เมาส์ที่ไอเทมในเกมแล้วกด **Ctrl+D** หน้าต่างราคาจะเปิดข้างเมาส์ กด **Esc** หรือคลิกที่อื่นเพื่อปิด
- คลิกบรรทัด mod/property เพื่อเลือกว่าจะค้นด้วยอะไร แก้ค่า min/max ได้ที่แถบด้านขวา แล้วกด **ค้นหา**
- **ตรงตัว (Exact)** ค้นด้วยค่าของไอเทม, **กว้าง (-10%)** ลดค่าลง 10% เพื่อหาของที่ใกล้เคียง
- Currency, card, fragment ฯลฯ ใช้ bulk exchange และแสดงราคาจาก poe.ninja ด้วย
- ลากแถบหัวเพื่อย้ายหน้าต่าง (จะเปิดที่เดิมครั้งต่อไป) ดับเบิลคลิกแถบหัวเพื่อกลับไปเปิดข้างเมาส์

### ตั้งค่า (ปุ่ม ⚙ หรือคลิกขวาไอคอนที่ tray → ตั้งค่า)
- **ปุ่มเช็คราคา:** เปลี่ยนจาก Ctrl+D ได้ ต้องมี Ctrl หรือ Alt ร่วมด้วย (ยกเว้น F1–F24)
- **ภาษา:** ไทย / English
- **อัปเดต:** ดูเวอร์ชันและตรวจสอบอัปเดต

### อัปเดต
โปรแกรมเช็คเวอร์ชันใหม่ตอนเปิด ถ้ามีจะถามว่า "อัปเดตเลยไหม" กดแล้วจะดาวน์โหลด ติดตั้ง และเปิดใหม่ให้เอง
ระหว่างเล่นจะไม่มีหน้าต่างเด้ง แต่เมนูที่ tray จะเปลี่ยนเป็น "อัปเดตเป็นเวอร์ชัน …" ให้กดเองเมื่อสะดวก
ไฟล์อัปเดตทุกไฟล์มีลายเซ็น ถ้าไฟล์ไม่ตรงกับลายเซ็น โปรแกรมจะไม่ยอมติดตั้ง

### Stash Tracker (beta)
คลิกขวาไอคอนที่ tray → **Stash Tracker (beta)** ใช้ติดตามมูลค่า stash ตามเวลา ต้องใช้ **POESESSID**
- POESESSID เก็บใน Windows Credential Manager และส่งไปที่ pathofexile.com เท่านั้น
- **ห้ามให้ค่านี้กับใคร** (เข้าบัญชีบนเว็บได้เกือบทั้งหมด) ถ้าคิดว่ารั่วให้ logout จาก pathofexile.com
- GGG ไม่ได้รับรองการอ่าน stash ด้วยวิธีนี้ (ดูข้อ 7i ใน [Terms of Use](https://www.pathofexile.com/legal/terms-of-use-and-privacy-policy)) ใช้ด้วยความเข้าใจ

### ข้อมูลของคุณ
- ส่งข้อมูลไปที่ pathofexile.com (ค้นหาราคา) และ poe.ninja (ราคาอ้างอิง) เท่านั้น
- ไฟล์ตั้งค่าอยู่ที่ `%APPDATA%\com.poelite.overlay\` ในเครื่องคุณ ไม่ส่งไปไหน
- log การเช็คราคา **ปิดไว้เป็นค่าเริ่มต้น** เปิดได้ในหน้าตั้งค่าเมื่ออยากส่งปัญหาราคาผิด (ไฟล์ `price-checks.jsonl` ในโฟลเดอร์เดียวกัน) ปิดแล้วไฟล์จะถูกลบ

### กฎของ GGG
1 การกดปุ่ม = 1 action: โปรแกรมแค่ส่ง Ctrl+Alt+C ให้เกม copy ข้อความไอเทมแล้วค้นราคา ไม่อ่านหน่วยความจำเกม ไม่แก้ไฟล์เกม และทำตาม rate limit ของ trade API

---

## English

### Install
1. Download `PoE-Lite-Overlay_x.y.z_x64-setup.exe` from [Releases](https://github.com/zyser007/poe-lite-overlay/releases/latest).
2. Run it. If Windows shows **"Windows protected your PC"**, click **More info → Run anyway**
   (the app isn't code-signed with a paid certificate; all source code is in this repo).
3. Set the game to **Windowed Fullscreen** or Windowed (overlays can't draw over Exclusive Fullscreen).

### Use
- Hover over an item in game and press **Ctrl+D**. The price window opens next to the cursor; **Esc** or a click elsewhere closes it.
- Click mod/property lines to choose what to search for, edit min/max in the strip on the right, then **Search**.
- **Exact** searches the item's own values; **Broad (-10%)** lowers them by 10% to find similar items.
- Currency, cards, fragments etc. use the bulk exchange, plus a poe.ninja price.
- Drag the title bar to move the window (it reopens there); double-click it to open next to the cursor again.

### Settings (⚙ button, or right-click the tray icon → Settings)
- **Price check key:** change Ctrl+D; it needs Ctrl or Alt (F1–F24 can be used alone).
- **Language:** ไทย / English.
- **Updates:** see the version and check for updates.

### Updates
The app checks for a new version when it starts and asks "Update now?". It then downloads, installs and restarts by itself.
While you play nothing pops up; the tray menu changes to "Update to version …" instead.
Every update is signed; a file that doesn't match the signature is refused.

### Stash Tracker (beta)
Right-click the tray icon → **Stash Tracker (beta)** to track your stash value over time. It needs your **POESESSID**.
- POESESSID is kept in Windows Credential Manager and only ever sent to pathofexile.com.
- **Never share it** (it gives access to almost your whole web account). If you think it leaked, log out on pathofexile.com.
- GGG doesn't officially support reading the stash this way (see 7i in the [Terms of Use](https://www.pathofexile.com/legal/terms-of-use-and-privacy-policy)). Use it knowing that.

### Your data
- The app only talks to pathofexile.com (price searches) and poe.ninja (reference prices).
- Settings stay on your PC in `%APPDATA%\com.poelite.overlay\`.
- The price-check log is **off by default**. Turn it on in Settings to report a wrong price (`price-checks.jsonl` in the same folder); turning it off deletes it.

### GGG's rules
One key press = one action: the app sends Ctrl+Alt+C so the game copies the item text, then searches. It doesn't read game memory, doesn't touch game files, and follows the trade API rate limits.

---

## Development

Needs Rust (rustup) with the Visual Studio C++ Build Tools, Node.js 20+, and WebView2 (included in Windows 10/11).

```powershell
npm install
npm run tauri dev                      # run with hot reload
npm test                               # unit tests (parser, stat matching, queries, rate limiter)
npx vite-node scripts/live-check.ts    # real queries against the trade API of both games
npx vite                               # UI previews with mock data: /dev/preview-overlay.html, /dev/preview-stash.html
```

### Releasing
```powershell
.\scripts\release.ps1 -Version 0.2.1 -Notes "What changed"            # build + sign into release\0.2.1\
.\scripts\release.ps1 -Version 0.2.1 -Notes "What changed" -Publish   # also tag, push and create the GitHub release
```
The updater reads `latest.json` from the newest GitHub release. Updates are signed with the private key at
`%USERPROFILE%\.tauri\poe-lite-overlay.key`. **Never commit or share it**, and keep a backup:
without it, installed copies can no longer auto-update.

### Layout
| Path | What it does |
|---|---|
| `src-tauri/src/lib.rs` | hotkey, sending Ctrl+Alt+C, clipboard, window placement, HTTP, settings, tray |
| `src-tauri/src/update.rs` | update checks, the "update now?" dialog, install |
| `src-tauri/src/win.rs` | Win32: focused window, cursor position, SendInput |
| `src-tauri/src/stash.rs` | POESESSID in Credential Manager, stash requests, history and log files |
| `src/parser.ts` | item text (normal and advanced copy) → data |
| `src/stats.ts` | mod ↔ trade stat matching, pseudo stats, base types |
| `src/trade.ts` | default filters, trade queries for both games, bulk exchange, estimates |
| `src/ninja.ts` / `src/ratelimit.ts` / `src/api.ts` | poe.ninja prices, GGG rate limits, network layer |
| `src/main.ts` / `src/style.css` | the price-check overlay |
| `src/i18n.ts` | Thai / English texts |
| `src/stash/` | Stash Tracker window |
| `dev/` | UI previews with mock data |

## Credits
- The price window's layout and search defaults follow [PoE Overlay](https://github.com/PoE-Overlay-Community/PoE-Overlay-Community-Fork) (MIT).
- No game art or fonts are bundled: headers are drawn in CSS and text uses fonts that come with Windows.
- Not affiliated with or endorsed by Grinding Gear Games. Path of Exile is a trademark of Grinding Gear Games.
