# Changelog

All notable changes to Chatwharf. Versions follow the extension's `manifest.json`.

## 1.0.3 (2026-12-11)

- Fixed: attached files (for example PowerPoint presentations) could end up damaged inside the export zip, so zip tools refused to extract them. The cause was a bug in the compression library; Chatwharf now uses fflate 0.8.4 and checks every compressed file before writing it, storing it uncompressed if the check fails. Chat texts were not affected.
- Files that are already compressed (Office documents, PDFs, photos, videos, archives) are stored in the zip as they are, also when the download does not say what type they are.

## 1.0.2 (2026-12-09)

- Simpler toolbar icon (16 and 32 px) that stays readable on light and dark toolbars.

## 1.0.1 (2026-12-08)

- The Chatwharf logo is now the extension icon (toolbar, extensions page, side panel button).
- Shorter extension description, ready for the Chrome Web Store.

## 1.0.0 (2026-12-08)

First public release.

### Export
- Export one chat, a selection, or whole ChatGPT projects (including chats the sidebar never loaded) to HTML, Markdown, Open WebUI JSON and raw JSON, in one zip.
- One folder per project plus `_No project`; the project is recorded in every file and in `manifest.json`.
- Images (uploads, generated images, code-interpreter charts) and uploaded files are saved next to each chat. Missing files are marked with the reason and never stop an export.
- Citations become links with a per-message source list. ChatGPT widgets become readable text: file mentions, image searches, product lists, stock quotes, YouTube links, news lists, maps of places and math blocks. Canvas documents are rebuilt; voice chats keep their transcriptions.
- `manifest.json` with the status of every chat and file, `errors.txt`, and a content-free log in every zip.
- File names short enough for Windows' built-in *Extract all*; optional ASCII-only names.

### Large exports
- Automatic pacing to ChatGPT's request allowance (about 200 chats quickly, then about 1 per minute), with a time estimate and an expected end time.
- Progress saved after every chat: pause, close the panel or restart the browser, then resume.
- Local cache: unchanged chats and files are not downloaded again.

### Privacy and security
- Read-only GET requests to a fixed list of chatgpt.com endpoints; no other hosts, no analytics, no remote code.
- The login token stays in the ChatGPT tab's memory and is never stored, logged or exported.
