// groups.js: folds YAMNet's 521 sound labels into the 8 kinds of sound
// the poster knows how to draw.

export const GROUPS = [
  { key: 'other', name: 'other sounds', title: 'NOISE!', draws: 'confetti' },
  { key: 'sing', name: 'singing & music', title: 'SING IT', draws: 'a ribbon' },
  { key: 'hum', name: 'humming', title: 'HMMMM', draws: 'rings' },
  { key: 'talk', name: 'talking', title: 'SAY IT', draws: 'word bricks' },
  { key: 'laugh', name: 'laughter', title: 'HA HA HA', draws: 'bubbles' },
  { key: 'clap', name: 'claps & taps', title: 'CLAP!', draws: 'bursts' },
  { key: 'whistle', name: 'whistling', title: 'WHISTLE', draws: 'curls' },
  { key: 'breath', name: 'breath & sighs', title: 'BREATHE', draws: 'clouds' },
];

const EXACT = {
  Humming: 2,
  Whistling: 6, Whistle: 6, 'Sine wave': 6, 'Tuning fork': 6,
  Laughter: 4, 'Baby laughter': 4, Giggle: 4, Snicker: 4, 'Belly laugh': 4, 'Chuckle, chortle': 4,
  Hands: 5, 'Finger snapping': 5, Clapping: 5, Applause: 5, Cheering: 5, Tap: 5, Knock: 5,
  'Slap, smack': 5, 'Drum': 5, 'Snare drum': 5, Percussion: 5, 'Wood block': 5,
  Whispering: 7, Sigh: 7, Breathing: 7, Wheeze: 7, Snoring: 7, Gasp: 7, Pant: 7, Snort: 7,
  Cough: 7, 'Throat clearing': 7, Sneeze: 7, Sniff: 7, Groan: 7, Grunt: 7,
  'Crying, sobbing': 7, Whimper: 7, 'Wail, moan': 7,
  Speech: 3, 'Child speech, kid speaking': 3, Conversation: 3, 'Narration, monologue': 3,
  Babbling: 3, 'Speech synthesizer': 3, Shout: 3, Bellow: 3, Whoop: 3, Yell: 3,
  'Children shouting': 3, Screaming: 3, Chatter: 3, 'Hubbub, speech noise, speech babble': 3,
  Singing: 1, Choir: 1, Yodeling: 1, Chant: 1, Mantra: 1, 'Child singing': 1,
  'Synthetic singing': 1, Rapping: 1, Music: 1, 'Musical instrument': 1,
};

export function groupOfLabel(name) {
  if (name in EXACT) return EXACT[name];
  if (/music|singing|song/i.test(name)) return 1;
  return 0;
}

// categories: [{ categoryName, score }] from the classifier.
// Returns { group, scores: Float32Array(8) }. Silence counts for nothing.
export function groupScores(categories) {
  const scores = new Float32Array(GROUPS.length);
  for (const c of categories) {
    if (c.categoryName === 'Silence') continue;
    scores[groupOfLabel(c.categoryName)] += c.score;
  }
  let best = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[best]) best = i;
  return { group: scores[best] > 0.08 ? best : 0, scores };
}
