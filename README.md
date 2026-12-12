# AI Hunger Games

![Key art](public/assets/img/keyart.jpg)

Claude, Codex and a local Qwen fight to the last one standing in a live 3D arena. Every plan, taunt and betrayal comes from a real model call.

## Run it

Built for Windows with Node 22 or newer. Double-click `start.bat`, or run `npm install` and `npm start`, then open http://localhost:4600.

Each seat needs to be ready once:

- **Claude** uses the Claude CLI with your own login. If the title screen says it is not signed in, it shows the exact sign-in command.
- **Codex** uses the Codex app's own command line and login.
- **Qwen** runs in Ollama on this PC. The 27B model thinks better; `qwen3:4b` answers much faster.

Choose the model, thinking effort and time limit for each seat at http://localhost:4600/admin, where you can also test a model before a match. Choices are saved in `settings.json`.

Switch tributes on or off there or on the title screen. With two switched on, the match is a one-on-one.

Any seat can be a scripted bot instead. Bots are labelled as bots everywhere.

## How a round works

1. Each tribute gets a private briefing: only what it can see, remember or hear.
2. All of them choose three actions in secret, at the same time. Thinking speed gives no advantage.
3. The actions play out together, step by step.

The fire ring starts closing in round 4, night falls every four rounds, and supplies drop on rounds 3, 7, 11 and so on. If a model fails to answer in time, its tribute stands and defends, and the screen says so.

## Watching

- Click a tribute's card to follow it. Drag the scene to steer the camera yourself.
- Cards show each tribute's secret thought. The other tributes never see it.
- You can send one sponsor gift every three rounds.
- Finished matches are saved in `matches/` and can be replayed from the title screen.
- A match pauses when nobody is watching, so it does not spend your usage.

## TikTok view

Press **TikTok view** on the title screen or during a match for a vertical 9:16 picture, or open http://localhost:4600/?view=tiktok. The camera, text and speech bubbles are laid out for a phone, and the parts TikTok covers with its own buttons stay clear. **Wide view** switches back. Secret thoughts and sponsor gifts only show in the wide view.

## Make a video

With the server running, `npm run record` turns the newest saved match into a full HD MP4 with sound in `videos/`. Add a match id from `matches/` to pick another: `npm run record -- 2026-12-11T23-55-27`. It needs Chrome or Edge, and ffmpeg. Add `--tiktok` for a vertical 1080x1920 video. Rendering takes about four times the length of the video.

## Usage

Claude and Codex calls count toward your subscriptions: one call per round each, usually 10 to 20 per match. Both run with tools switched off in an empty temp folder, so a match cannot touch your files.

## Code

| Path | What it does |
| --- | --- |
| `server/engine.js` | All game rules, map and fog of war |
| `server/agents.js` | Calls to Claude, Codex and Ollama |
| `server/settings.js` | Saved choices from the admin page |
| `server/index.js` | Web server, match loop, replays |
| `public/js/` | Three.js arena, animation, effects, interface |
| `tools/build_assets.py` | Builds every 3D model in Blender |
| `test/` | `npm test` plays 1,300 bot matches and checks rules and fairness |

To rebuild the models: `blender -b --factory-startup -P tools/build_assets.py`

## Privacy

The server only answers on this PC. No keys are stored in this project: Claude and Codex use the logins of their own command-line tools. Saved matches, videos and settings stay out of git.

## License

[MIT](LICENSE)
