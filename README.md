# Earshot

**An AI listens to you, then prints what it heard as a poster.**

Sing, talk, laugh, whistle or clap into your mic. A sound-recognition model runs inside your browser and works out, every half second, what kind of sound it's hearing. Each kind of sound draws its own shape, and the whole take turns into a one-off poster you can save, share as a link, and play back.

**Try it:** https://naenalie.github.io/earshot/

![Earshot: the mic card and a poster the AI printed from a demo tune](docs/screenshot.png)

## What happens when you press the mic

1. Your browser keeps the last second of sound in memory.
2. Every 0.5 s that second goes through **YAMNet**, Google's sound classifier trained on 521 kinds of sound (AudioSet). It runs on your device through MediaPipe and WebAssembly. The page shows its top three guesses live, with scores.
3. The 521 labels are folded into 8 kinds of sound, and each kind draws something different:

| The AI hears | It draws |
| --- | --- |
| singing, music | a thick ribbon that follows your melody |
| humming | rings |
| talking, shouting | word bricks |
| laughter | bubbles |
| claps, snaps, taps | comic bursts, one per hit |
| whistling | curls |
| breathing, sighs, coughs | clouds |
| anything else | confetti |

4. Pitch is tracked separately with the YIN algorithm, so higher notes sit higher on the line. Louder sounds draw fatter shapes.
5. When you stop, the kind of sound the AI heard most picks the poster's colour and its headline ("SING IT", "HA HA HA", "CLAP!"). The bottom of the poster lists what the AI heard ("58% laughter, 18% talking") and the note you sang most.

Time runs along a dotted snake from top left to bottom right, so you can read the poster like a score.

## Things you can do with a poster

- **Play it back.** The poster replays as a hum with claps, redrawing itself in time.
- **Share it.** The link holds the whole poster: 2 bytes for every 50 ms (pitch, loudness, a new-sound flag and the sound type). A 40 second take fits in about 2,000 characters. No audio is in it.
- **Save it** as a 1800 × 2400 PNG or as an SVG.

No mic? The demo tune plays a short synth melody with claps through the exact same pipeline.

## Privacy

Nothing you say leaves the page. The model, the WebAssembly runtime and the fonts are served from this repo, so the app makes no calls to anyone else once loaded.

## Running it locally

It's a static site with no build step. Any local server works:

```
npx http-server .
```

Then open http://localhost:8080. Browsers only allow the mic on `localhost` or HTTPS.

Tests for the drawing, the label grouping and the link format run in Node:

```
node --test tests/*.mjs
```

## How the code is laid out

| File | What it does |
| --- | --- |
| `js/ear.js` | loads YAMNet with MediaPipe and classifies one second of audio |
| `js/groups.js` | folds YAMNet's 521 labels into 8 kinds of sound |
| `js/audio.js` | mic and demo input, loudness, YIN pitch, onsets, playback |
| `js/poster.js` | turns the frames into the poster SVG (no DOM, testable in Node) |
| `js/codec.js` | packs frames into the share link |
| `js/app.js` | the page |

## Credits

- [YAMNet](https://www.kaggle.com/models/google/yamnet) by Google, Apache 2.0, in the MediaPipe audio classifier build.
- [MediaPipe Tasks Audio](https://www.npmjs.com/package/@mediapipe/tasks-audio) by Google, Apache 2.0. Its license and notice files are in `vendor/mediapipe/`.
- Fonts: Bowlby One, Rubik and Patrick Hand, all under the SIL Open Font License.

## License

MIT for the code in this repo. The vendored model and runtime keep their own Apache 2.0 license.
