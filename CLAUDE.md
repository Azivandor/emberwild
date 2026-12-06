# Emberwild

A browser-based 3D fantasy RPG built with Three.js. The long-term plan and roadmap are in `docs/DESIGN.md`. Read it before starting a new phase.

## Layout

- `index.html`, `style.css`: page, HUD and menus
- `main.js`: the whole game (prototype; to be split into modules in Phase 1)
- `lib/`: vendored Three.js r187 (`three.module.js` imports `three.core.js`)
- `README.md`: also the Hugging Face Space config (the YAML header with `sdk: static` must stay at the top)

## Run locally

No build step yet. Serve the folder and open it:

    python3 -m http.server 8123

## Test

Use Playwright with Chromium headless. WebGL needs software rendering flags:

    chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })

`window.__game` exposes `state`, `player`, `enemies`, `troll`, `heightAt`, `startGame` and `keys` for scripted tests.
Check that there are no page errors, take screenshots and look at them. Headless frame rates (about 8 fps) say nothing about real hardware.

## Deploy

The game is hosted on the Hugging Face Static Space `Azivandor/emberwild` (https://huggingface.co/spaces/Azivandor/emberwild).
A Hugging Face token is saved as a network secret in the cloud environment, so the proxy adds it to requests to huggingface.co.
Upload with `huggingface_hub` and a placeholder token:

    HF_TOKEN=proxy-injected python3 -c "from huggingface_hub import HfApi; HfApi().upload_folder(folder_path='.', repo_id='Azivandor/emberwild', repo_type='space', ignore_patterns=['.git/*', '.gitignore', 'CLAUDE.md', 'docs/*'])"

Deploy only after the smoke test passes, and only when the user asks.

## Conventions

- Original content only: no names, characters or art from existing games.
- Third-party assets must be CC0 or similarly permissive; record each source and license in `docs/CREDITS.md`.
- Keep the game playable after every change.
