// ear.js: the AI part. Runs Google's YAMNet sound classifier in the browser
// through MediaPipe (WebAssembly). The model and runtime are served from this
// site; no sound leaves the page.

import { AudioClassifier, FilesetResolver } from '../vendor/mediapipe/audio_bundle.mjs';
import { groupScores } from './groups.js?v=5';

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
  const last = results[results.length - 1];
  const cats = last?.classifications?.[0]?.categories || [];
  const { group, scores } = groupScores(cats);
  return {
    top: cats.slice(0, 3).map((c) => ({ name: c.displayName || c.categoryName, score: c.score })),
    group,
    scores,
  };
}
