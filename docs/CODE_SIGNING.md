# Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io/),
certificate by [SignPath Foundation](https://signpath.org/).

## What is signed

The Windows builds of JenderalCode Desktop published on the
[GitHub releases page](https://github.com/mohammadirham37/jenderal_code_desktop/releases):
the application binary (`jenderalcode-desktop.exe`) and the NSIS installer
(`JenderalCode_<version>_x64-setup.exe`). Both are built from this
repository's source by the release workflow
(`.github/workflows/release.yml`) on GitHub Actions and sent to SignPath from
that workflow; nothing built on a personal machine is signed. Third-party
libraries are compiled into the binary from their published sources; the
installer framework (NSIS) and its plugins are not ours and are not signed by
us.

Separately, every release bundle is signed with the app's own updater key
(minisign); installed apps only accept updates carrying that signature.

## Team roles

- Committers and reviewers:
  [members of this repository](https://github.com/mohammadirham37/jenderal_code_desktop/graphs/contributors)
  with write access; changes from anyone else are reviewed by them before
  they are merged.
- Approvers: [mohammadirham37](https://github.com/mohammadirham37), the
  repository owner, who approves every signing request in SignPath.

Every release is a tagged commit on `main`; each signing request is approved
by hand after checking that it comes from the release workflow for that tag.

## Privacy policy

JenderalCode Desktop has no telemetry or analytics. It does not send
information to any networked system unless the user asks for it or turns the
feature on, with this exception:

- **Update check**: at launch and every 6 hours the app downloads
  `latest.json` from this repository's GitHub releases to see whether a newer
  version exists. GitHub's [privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement)
  applies to that request.

Connections the user starts or enables:

- **AI providers** the user configures (OpenAI, Anthropic, Google, and
  others): the prompts, conversation and project file content the agent
  sends go to that provider under its own privacy policy. API keys stay on
  the computer.
- **JenderalCode Cloud AI** (optional sign-in with Google): requests go to the
  JenderalCode router, which stores the account email and per-request usage
  counts (model, tokens, time) for limits and billing; QRIS payments are
  handled by SumoPod. The Git panel's AI button sends the change summary and
  diff to the same router, only when the user clicks it.
- **Remote control from a phone** (off by default): messages pass through
  the JenderalCode relay end-to-end encrypted; the relay sees only device
  identifiers and timing.
- **Agent tools** approved by the user: `web_fetch` (the URL given),
  `web_search` (DuckDuckGo), MCP servers the user adds, and language servers
  or formatters downloaded from npm when automatic download is on.
- **Agent CLI usage view**: when opened, it asks Anthropic and OpenAI for the
  user's own Claude Code / Codex usage with the tokens those CLIs stored
  locally.
- **Installing agent CLIs** from the "+" menu runs the vendor's official
  installer after the user confirms the command.
