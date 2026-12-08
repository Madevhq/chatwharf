# Contributing to Chatwharf

Thanks for your interest in Chatwharf.

## What we accept right now

- **Issues are welcome:** bug reports, exports that broke after a ChatGPT update, and feature ideas.
- **Pull requests are not accepted yet.** Code contributions need a Contributor License Agreement, which is still being prepared. Until it is in place, please open an issue instead of a pull request; it will be credited when the change lands.

## Reporting a bug

Please include:

- your Chrome version and the Chatwharf version (shown in `chrome://extensions`);
- what you did, what you expected and what happened;
- the log, if it helps: side panel → **Tools** → **Download log**. The log contains no chat content, only counts, timings and error codes. Look at it before you attach it.

Never post chat content, login tokens, cookies or account details in an issue.

## Security issues

Please report vulnerabilities privately through GitHub's **Report a vulnerability** button on the repository's *Security* tab, not in a public issue.

## Ground rules for the code

These hold for every change:

- **Read-only:** only GET requests to the fixed list of chatgpt.com endpoints. Nothing that changes, archives or deletes anything in a user's account.
- **Never work around limits:** no bypassing of rate limits, "slow down" answers, Cloudflare checks or captchas. When ChatGPT asks to wait, Chatwharf waits.
- **The login token stays in the ChatGPT tab:** never stored, logged, exported or passed to the side panel.
- **Nothing leaves the browser:** no analytics, no telemetry, no other hosts, no remotely loaded code.
- **No new permissions** without a discussion in an issue first.
- **Logs stay content-free:** counts, timings and error codes only.

## Development

Requirements: Node.js 24 or newer.

```sh
npm ci            # install exactly the locked dependencies (install scripts are disabled in .npmrc)
npm run check     # type check, lint, tests and build
npm run build     # build the extension into dist/
```

Load `dist/` with **Load unpacked** in `chrome://extensions` (Developer mode). Tests use only synthetic data; never add real ChatGPT exports to the repository.

## License

Chatwharf is licensed under the GNU General Public License v3.0 (see [LICENSE](LICENSE)).
