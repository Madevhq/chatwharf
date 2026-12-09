<p align="center">
  <img src="assets/chatwharf-512.png" alt="Chatwharf logo: a chat bubble carrying a shipping container across a wharf" width="280">
</p>

# Chatwharf

**Export your ChatGPT conversations, whole projects included, to HTML, Markdown, Open WebUI JSON and raw JSON. One zip, built in your browser.**

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Madevhq/chatwharf?color=red" alt="License: GPL-3.0"></a>
  <a href="https://github.com/Madevhq/chatwharf/releases/latest"><img src="https://img.shields.io/github/v/release/Madevhq/chatwharf?color=blue" alt="Latest release"></a>
  <a href="https://chromewebstore.google.com/detail/chatwharf/nkiahhefkplmebfgehgjdlhbpkjmhgdb"><img src="https://img.shields.io/chrome-web-store/v/nkiahhefkplmebfgehgjdlhbpkjmhgdb?label=Chrome%20Web%20Store&color=4285F4" alt="Chrome Web Store version"></a>
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/chatwharf/nkiahhefkplmebfgehgjdlhbpkjmhgdb"><img src="assets/chrome-web-store-badge.png" alt="Available in the Chrome Web Store" height="60"></a>
</p>

Chatwharf is a Chrome extension. It runs only when you click, reads only your own chats from your own logged-in ChatGPT account, and nothing leaves your browser.

> Not affiliated with or endorsed by OpenAI. ChatGPT is a trademark of OpenAI. Chrome and the Chrome Web Store are trademarks of Google LLC.

## Features

- **Everything you want, nothing you don't.** Export one chat, a selection, or whole projects, including chats the ChatGPT sidebar never loaded. **Select all** works for projects and for chats outside projects.
- **Four formats in one zip.**
  - **HTML:** one self-contained file per chat, images embedded, no scripts.
  - **Markdown:** with front matter; works in Obsidian and most Markdown viewers.
  - **Open WebUI JSON:** ready for Open WebUI's *Import Chats*.
  - **Raw JSON:** exactly what ChatGPT returned, nothing lost.
- **Projects stay projects.** One folder per ChatGPT project, `_No project` for the rest, and the project is recorded in every file and in `manifest.json`.
- **Images and files.** Your uploads, generated images and code-interpreter charts, plus uploaded PDFs and documents, are saved next to each chat (up to 25 MB each). Files ChatGPT no longer stores are marked as missing; they never stop an export.
- **ChatGPT extras as readable text.** Citations become links with a source list, and widgets become text: file mentions, image searches (links only, no third-party images loaded), product lists, stock quotes, YouTube links, news lists, maps of places and math blocks. Canvas documents are rebuilt as you saw them. Voice chats keep their transcriptions.
- **Built for large exports.** ChatGPT allows about 200 chats quickly, then about 1 per minute. Chatwharf paces itself to that limit instead of running into it, shows how long the export will take and when it should be done, and saves its progress after every chat. **Pause**, close the panel or restart the browser, then **Resume**.
- **Cache.** Chats and files already downloaded and unchanged cost no requests, so exporting again in another format takes seconds.
- **Clear results.** Every zip has a `manifest.json` (machine-readable status of every chat and file), an `errors.txt` and a content-free log.
- **Clean file names.** Short enough for Windows' built-in *Extract all*, safe on every system; the full titles stay inside the files. Optional ASCII-only names.
- **Your choice of detail.** Reasoning and tool steps are off by default and can be switched on; ChatGPT's tracking parameter (`utm_source=chatgpt.com`) is removed from links.

## Privacy and security

- **Permissions:** `sidePanel`, `downloads` (to save the zip), `storage` (settings, log, resume checkpoints) and access to `https://chatgpt.com/*` only.
- **Read-only:** only GET requests to a fixed list of ChatGPT endpoints. Chatwharf cannot change, archive or delete anything in your account.
- **Your login stays in the ChatGPT tab.** The session token is used in memory only; it is never stored, logged or exported.
- **No analytics, no telemetry, no remote code,** and no other hosts. File download links are followed only when they point to chatgpt.com itself.
- **The log contains no chat content:** only counts, timings and error codes.

## Install

**From the Chrome Web Store:** open [Chatwharf in the Chrome Web Store](https://chromewebstore.google.com/detail/chatwharf/nkiahhefkplmebfgehgjdlhbpkjmhgdb), click **Add to Chrome**, then reload any open chatgpt.com tab once. Chrome keeps the extension up to date. Requires Chrome 116 or newer.

**From source** (Node.js 24 or newer):

```sh
npm ci
npm run build
```

Then, in Chrome 116 or newer: open `chrome://extensions`, switch on **Developer mode**, click **Load unpacked** and select the `dist/` folder. Reload any open chatgpt.com tab once.

**Updating a source install:** build again, click **Reload** on the extension in `chrome://extensions`, and reload the ChatGPT tab. Don't remove the extension: that deletes its cache and any unfinished export.

## Use

1. Open chatgpt.com and log in.
2. Click the Chatwharf icon. The side panel lists your **Projects** and your **Chats** outside projects.
3. Select chats, or tick a project to export all of its chats. **Current chat** selects the chat open in the tab.
4. Choose formats and details under **Options**.
5. Click **Export**. The zip goes to your Downloads folder.

### Large exports: the limit of about 200 chats

> [!NOTE]
> **ChatGPT lets an account download about 200 chats quickly, then only about 1 more per minute.** This is ChatGPT's own limit, not Chatwharf's, and it can change. Chatwharf slows down to that pace by itself instead of running into it, so a first export of 1,000 chats takes roughly 14 hours.
>
> **Workaround:** when the first ~200 chats are done and the export slows down, click **Pause** (or simply close the panel), wait a few hours, then click **Resume**. The allowance refills while you wait (about 3 to 4 hours for the full 200), so the next batch goes quickly again. The total time is about the same, but your browser doesn't have to keep running, and you can spread a large export over several sessions or days.
>
> **You can close the browser, or even restart your computer.** Every chat already downloaded stays in Chatwharf's local cache in your browser, and the progress of the export is saved after every chat. When you come back, open chatgpt.com with the same account and open the Chatwharf panel: it shows the unfinished export with a **Resume** button and continues where it stopped. Chats already in the cache are not downloaded again, and chats that are unchanged since an earlier export never count against the limit. **Discard** drops only the unfinished export; the downloaded chats stay in the cache, so starting again is quick. Downloaded chats are deleted only when you clear the cache under **Tools** or remove the extension.

### What's in the zip

```
chatgpt-export-YYYY-MM-DD_HHMM/
├── <Project name>/<chat title>.html|.md   one folder per ChatGPT project
├── <Project name>/assets/                 images and uploaded files of those chats
├── _No project/                           chats outside projects (with their own assets/)
├── raw/<conversation-id>.json             exactly what ChatGPT returned
├── openwebui-import.json                  for Open WebUI's Import Chats
├── manifest.json                          status of every chat and file
├── export-log.jsonl                       log of this export (content-free)
└── errors.txt                             failed or partial chats
```

## Roadmap

The ChatGPT exporter in this repository is free and open source. Planned next:

- **More platforms**, exported into the same format: Claude, Google Gemini, DeepSeek, Microsoft Copilot, Grok, Kimi and Duck.ai.
- **Chatwharf importer:** a web app, shipped as a Docker image, that imports exports into Open WebUI with folders per account and project, and attaches images and files like normal uploads.

## Good to know

- Chatwharf exports only your own conversations from your own account, and only when you click. ChatGPT's terms of use restrict automated data extraction, so third-party tools like this one may conflict with them; you are responsible for how you use it. OpenAI's built-in data export (Settings → Data controls → Export data) is the safest way to get a complete copy of your data.
- Chatwharf never works around ChatGPT's limits: when ChatGPT asks it to slow down, it waits.
- ChatGPT's internal API is undocumented and changes. If an export breaks after a ChatGPT update, please open an issue.

## Contributing

Bug reports and ideas are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Copyright (C) 2026 Madev – Ahmed Amine Mchayaa.

Chatwharf is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License, version 3, as published by the Free Software Foundation. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See [LICENSE](LICENSE) for the full text.
