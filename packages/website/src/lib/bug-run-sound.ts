import type { RunEvent } from "./bug-run";

const ROOT = 110;
const VOLUME = 0.42;
const BEAT_SECONDS = 60 / 132 / 4;
const LOOKAHEAD_SECONDS = 0.16;
const STEPS_PER_CHORD = 16;
const CHORDS = [
  [0, 3, 7, 10],
  [-4, 0, 3, 7],
  [3, 7, 10, 14],
  [-2, 2, 5, 10],
];
const BASS_STEPS = [0, 3, 6, 8, 11, 14];
const PLUCK_ORDER = [0, 2, 1, 3, 2, 1, 3, 2];

interface Note {
  wave: OscillatorType;
  from: number;
  until: number;
  seconds: number;
  loudness: number;
  delay: number;
}

const getPitch = (step: number) => ROOT * 2 ** (step / 12);

const getNote = (
  wave: OscillatorType,
  from: number,
  until: number,
  seconds: number,
  loudness: number,
  delay = 0,
): Note => ({ wave, from, until, seconds, loudness, delay });

export const createRunSound = () => {
  const context = new AudioContext();
  const output = context.createDynamicsCompressor();
  const volume = context.createGain();
  volume.gain.value = VOLUME;
  output.connect(volume).connect(context.destination);
  const music = context.createGain();
  const filter = context.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 1400;
  filter.connect(music).connect(output);
  const hiss = context.createBuffer(1, context.sampleRate / 4, context.sampleRate);
  const samples = hiss.getChannelData(0);
  for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1;
  let step = 0;
  let nextStepAt = 0;
  let pips = 0;
  let chord = CHORDS[0];

  const playNote = (note: Note, target: AudioNode, time: number) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = time + note.delay;
    oscillator.type = note.wave;
    oscillator.frequency.setValueAtTime(note.from, start);
    oscillator.frequency.exponentialRampToValueAtTime(note.until, start + note.seconds);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(note.loudness, start + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + note.seconds);
    oscillator.connect(gain).connect(target);
    oscillator.start(start);
    oscillator.stop(start + note.seconds + 0.02);
  };

  const playHiss = (time: number, seconds: number, loudness: number, pitch: number) => {
    const source = context.createBufferSource();
    const gain = context.createGain();
    const band = context.createBiquadFilter();
    source.buffer = hiss;
    band.type = "highpass";
    band.frequency.value = pitch;
    gain.gain.setValueAtTime(loudness, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + seconds);
    source.connect(band).connect(gain).connect(output);
    source.start(time);
    source.stop(time + seconds);
  };

  const getNotes = (event: RunEvent, combo: number): Note[] => {
    if (event === "jump") return [getNote("triangle", 260, 620, 0.15, 0.2)];
    if (event === "land") return [getNote("sine", 150, 60, 0.1, 0.4)];
    if (event === "bounce")
      return [getNote("triangle", 180, 1100, 0.34, 0.3), getNote("sine", 90, 280, 0.3, 0.4)];
    if (event === "boost") return [getNote("sawtooth", 110, 520, 0.4, 0.13)];
    if (event === "fall")
      return [getNote("triangle", 520, 50, 0.9, 0.35), getNote("sine", 110, 34, 1, 0.5, 0.1)];
    if (event === "pip") {
      const tone = getPitch(24 + chord[pips % 4] + 12 * (Math.floor(pips / 4) % 2));
      return [getNote("sine", tone, tone, 0.14, 0.16)];
    }
    if (event === "catch") {
      const lift = getPitch(12 + chord[(combo - 1) % 4] + 12 * Math.floor((combo - 1) / 4));
      return [1, 1.5, 2].map((ratio, index) =>
        getNote("triangle", lift * ratio, lift * ratio, 0.3, 0.24, index * 0.05),
      );
    }
    return chord.map((tone, index) =>
      getNote("triangle", getPitch(tone + 24), getPitch(tone + 24), 0.5, 0.18, index * 0.07),
    );
  };

  const playStep = (time: number, energy: number) => {
    const inChord = step % STEPS_PER_CHORD;
    chord = CHORDS[Math.floor(step / STEPS_PER_CHORD) % CHORDS.length];
    if (step % 4 === 0) {
      playNote(getNote("sine", 150, 44, 0.18, 0.62), output, time);
      music.gain.setValueAtTime(0.45, time);
      music.gain.linearRampToValueAtTime(1, time + 0.18);
    }
    if (step % 8 === 4) playHiss(time, 0.12, 0.13, 1800);
    if (step % 4 === 2) playHiss(time, 0.045, 0.09, 7000);
    if (BASS_STEPS.includes(inChord)) {
      const low = getPitch(chord[0] - 12);
      playNote(getNote("sawtooth", low, low, 0.2, 0.3), filter, time);
    }
    if (energy > 0.25 || step % 2 === 0) {
      const tone = getPitch(chord[PLUCK_ORDER[step % PLUCK_ORDER.length]] + 12);
      playNote(getNote("square", tone, tone, 0.13, 0.05 + 0.05 * energy), filter, time);
    }
    if (inChord === 0)
      for (const tone of chord)
        playNote(getNote("triangle", getPitch(tone), getPitch(tone), 1.7, 0.07), filter, time);
  };

  return {
    play: (event: RunEvent, combo: number) => {
      pips = event === "pip" ? pips + 1 : 0;
      for (const note of getNotes(event, combo)) playNote(note, output, context.currentTime);
      if (event === "boost" || event === "bounce") playHiss(context.currentTime, 0.24, 0.16, 2500);
    },
    keepBeat: (energy: number) => {
      filter.frequency.setTargetAtTime(900 + energy * 3200, context.currentTime, 0.4);
      if (nextStepAt < context.currentTime) nextStepAt = context.currentTime + 0.03;
      while (nextStepAt < context.currentTime + LOOKAHEAD_SECONDS) {
        playStep(nextStepAt, energy);
        step++;
        nextStepAt += BEAT_SECONDS;
      }
    },
    setMuted: (isMuted: boolean) => {
      volume.gain.setTargetAtTime(isMuted ? 0 : VOLUME, context.currentTime, 0.02);
    },
    resume: () => void context.resume(),
    close: () => void context.close(),
  };
};
