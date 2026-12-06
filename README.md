---
title: Emberwild
emoji: 🔥
colorFrom: yellow
colorTo: red
sdk: static
pinned: false
short_description: A single-player 3D fantasy RPG in the browser
---

# Emberwild

A single-player 3D fantasy RPG built with Three.js and TypeScript. It runs entirely in the browser.

Save the village of Ashvale: take quests from Elder Maren, clear the goblin camps, hunt the wolves and defeat Grukk, the Troll King.

**Play:** https://huggingface.co/spaces/Azivandor/emberwild

## Controls

| Key | Action |
| --- | --- |
| WASD | Move |
| Shift | Sprint |
| Space | Jump (dodges the Troll King's slam) |
| Mouse | Look (click to lock the pointer, Esc to release), or hold the right mouse button |
| Left mouse / J | Sword strike |
| Q / right mouse | Fireball (15 mana) |
| R | Drink potion |
| E | Talk |
| Wheel | Zoom |

Progress is saved in the browser.

## Development

Requires Node.js 20 or later.

```bash
npm install
npm run dev        # local dev server at http://localhost:8123
npm run build      # type-check and build to dist/
npm run smoke      # automated playthrough in headless Chromium (needs Playwright)
npm run deploy     # build, smoke test, then upload dist/ to the Hugging Face Space
```

Game content (places, enemies, spawns, NPCs, items, quests) lives in `src/data/*.json`.
The plan and roadmap are in [`docs/DESIGN.md`](docs/DESIGN.md).

Three.js is MIT licensed.
