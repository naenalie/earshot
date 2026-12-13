// ear.js: the AI part. Runs Google's YAMNet sound classifier in the browser
// through MediaPipe (WebAssembly). The model and runtime are served from this
// site; no sound leaves the page.

import { AudioClassifier, FilesetResolver } from '../vendor/mediapipe/audio_bundle.mjs';
import { groupScores } from './groups.js?v=15';
import { labelId } from './labels-id.js?v=15';

let classifier = null;
let loading = null;

export function loadEar(base = new URL('..', import.meta.url).href) {
  if (classifier) return Promise.resolve(classifier);
  if (!loading) {
    loading = (async () => {
      const files = await FilesetResolver.forAudioTasks(`${base}vendor/mediapipe/wasm`);
      classifier = await AudioClassifier.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${base}models/yamnet.tflite` },
        maxResults: 12,
      });
      return classifier;
    })().catch((err) => {
      loading = null;
      throw err;
    });
  }
  return loading;
}

// samples: about one second of audio. Returns
// { top: [{ name, score }], group, scores } or null.
export function hear(samples, sampleRate) {
  if (!classifier) return null;
  const results = classifier.classify(samples, sampleRate);
  // MediaPipe cuts the clip into 0.975 s windows and pads the last one with
  // zeros, so the first window is the only one that is all real sound.
  const first = results[0];
  const cats = first?.classifications?.[0]?.categories || [];
  const { group, scores } = groupScores(cats);
  let sq = 0;
  for (let i = 0; i < samples.length; i++) sq += samples[i] * samples[i];
  return {
    debug: `rms ${Math.sqrt(sq / samples.length).toFixed(4)} · ${samples.length} @ ${sampleRate} · ${results.length} windows`,
    top: cats.slice(0, 3).map((c) => ({ name: labelId(c.categoryName || c.displayName), score: c.score })),
    group,
    scores,
  };
}
