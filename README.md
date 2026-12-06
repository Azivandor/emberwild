---
title: Emberwild
emoji: 🔥
colorFrom: yellow
colorTo: red
sdk: static
pinned: false
short_description: A small single-player 3D fantasy RPG in the browser
---

# Emberwild

A small single-player 3D fantasy RPG built with Three.js. It runs entirely in the browser and needs no build step.

Save the village of Ashvale: take quests from Elder Maren, clear the goblin camps, hunt the wolves and defeat Grukk, the Troll King.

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

Progress is saved in the browser's localStorage.

## Files

- `index.html`, `style.css`: page and HUD
- `main.js`: the whole game (world generation, combat, AI, quests, audio)
- `lib/`: vendored Three.js r187 (MIT license, see `lib/THREE-LICENSE`)
