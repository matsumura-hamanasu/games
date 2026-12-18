# Games repo — instructions for Claude

Phone-first browser games, one folder per game, each a self-contained `index.html`. Served by GitHub Pages.

- For any game-development task, load the `gummy-game-studio` skill first and follow it.
  For a narrow topic it points to the specialist skill (`game-feel`, `audio-design`, `game-ui-ux`, `web-game-playtest`, genre skills, `threejs-*`).
- Feel principles and the final checklist: `design/game-feel-guide.md`. Shared feel kit: `kit/feel-kit.js` (tests: `kit/feel-kit.test.js`, demo: `kit/feel-kit-demo.html`).
- Every change that alters what the player sees is checked in a real browser at 390×844 with touch input, and by looking at the screenshot. Passing logic tests alone is not enough.
- Third-party skills in `.claude/skills/` come from gamedev-skills/awesome-gamedev-agent-skills (Apache-2.0) and majidmanzarpour/threejs-game-skills (MIT); licences and source commits are in `.claude/licenses/`. Read any bundled script before running it. Skills that need Tripo, ElevenLabs or Gemini API keys are skipped when no key is set.
