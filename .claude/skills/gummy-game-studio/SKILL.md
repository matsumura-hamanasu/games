---
name: gummy-game-studio
description: Builds or polishes a smartphone browser game in this repo from a one-line idea to a finished, tested single-file game with strong game feel, UI and sound. Use for any new game, game improvement or "make it fun / feel better" request here.
---

# Gummy game studio

Turn a short idea into a finished phone game without asking questions. If the idea can be
read more than one way, build the most likely reading and say which one you chose.

## 0. Read first
- `design/game-feel-guide.md` (feel principles, tier table, final checklist).
- The genre skill: `puzzle`, `platformer`, `fps-shooter`, `roguelike`, `tower-defense`, `card-game`.
- 3D: `threejs-game-director`, then the specialist it names. three.js basics: `threejs-scene-setup`.
- If the request links a reference (post, video, page), read the original before building.

## 1. One-card plan (five lines, put it at the top of the hand-over)
- The moment a player would show a friend.
- The main verb with one finger, reachable by the thumb in the lower half.
- Why the player retries (near miss, 3 stars, record, chain).
- What makes it gummy: stretch, bounce, stick, melt, hardness. Real product names stay unchanged.
- Look: 5-colour palette at 70:25:5, one accent colour, rounded Japanese display font
  (M PLUS Rounded 1c / Zen Maru Gothic), a fixed corner-radius scale. No purple gradients,
  no glass on every card, no confetti for trivial events, no emoji icons.
Never clone a specific existing game. Same genre, original design.

## 2. First playable (the key moment first)
- One self-contained `index.html` in its own folder. Paste `kit/feel-kit.js` into it.
  Each frame: `dt = F.step(realDt)`; camera offset from `F.camera()`; draw `F.drawParticles`, `F.drawPops`, `F.drawFlash`.
  Every event goes through `F.feedback('small'|'medium'|'large', x, y, {...})`.
- Screens: title → play → result (stars pop one by one) → next / retry in one tap.
  Pause and sound toggle in the top corners. Primary action bottom-right or bottom-centre.
- Tutorial = an animated finger that makes the player do the first move. No text walls.
- `touch-action:none`, `viewport-fit=cover`, safe-area insets, no horizontal overflow at 390 px.

## 3. Play it yourself and improve (passes)
A pass = one change, replayed, then kept or reverted. Default 8 passes; 16+ when told to go all out.
Each pass:
1. Drive real touch input with Playwright at 390×844 (`web-game-playtest`). Assert before → input → after,
   a failure route and a restart. `kit/feel-kit.test.js` shows the pattern (time scale back to 1, shake back to 0).
2. Look at screenshots of the opening, a busy moment and the result yourself.
3. Play like a newcomer: first hesitation, a hint followed literally, a mindless tactic that always wins,
   time from a loss back to the interesting part.
4. Fix the most important observed issue: broken play or lost progress, then feel, then looks.
Finish with every box in the game-feel checklist ticked.

## 4. Hand over
- Add the game folder to this repo and update `index.html` (the portal). Assets used → `CREDITS.md` with source and licence.
- Report: link, how to play, the one before/after finding that mattered most, what was tested, passes used (e.g. 8/8), known gaps.

## Assets and 3D
- Free for commercial use: Kenney, Quaternius, Poly Haven (CC0); Poly Pizza (check CC-BY); Google Fonts (OFL).
- Sound: the ZzFX synth inside `kit/feel-kit.js`, tuned to the game's key. Paid generators (ElevenLabs) only when a key exists.
- 3D models: Sculta (Rust, code-built hard-surface GLB) or Meshy/Tripo MCP (text/image to rigged GLB) when connected.
  Blender is optional, not the default.
