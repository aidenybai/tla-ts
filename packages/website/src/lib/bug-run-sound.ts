import { getSpeed, type RunEvent } from "./bug-run";

const SCALE = [0, 3, 5, 7, 10];
const BASS = [0, 0, 12, 0, 7, 0, 10, 12, 0, 0, 12, 0, 5, 0, 3, 7];
const ROOT = 55;
const LOOKAHEAD_SECONDS = 0.15;
const VOLUME = 0.5;
const BEAT_METERS = 1.35;

interface Note {
  wave: OscillatorType;
  from: number;
  until: number;
  seconds: number;
  loudness: number;
  delay: number;
}

const getPitch = (step: number) => ROOT * 2 ** (step / 12);

export const createRunSound = () => {
  const context = new AudioContext();
  const output = context.createGain();
  output.gain.value = VOLUME;
  output.connect(context.destination);
  const bassFilter = context.createBiquadFilter();
  bassFilter.type = "lowpass";
  bassFilter.frequency.value = 420;
  bassFilter.connect(output);
  let beat = 0;
  let nextBeatAt = 0;

  const playNote = (note: Note, target: AudioNode, time: number) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = time + note.delay;
    oscillator.type = note.wave;
    oscillator.frequency.setValueAtTime(note.from, start);
    oscillator.frequency.exponentialRampToValueAtTime(note.until, start + note.seconds);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(note.loudness, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + note.seconds);
    oscillator.connect(gain).connect(target);
    oscillator.start(start);
    oscillator.stop(start + note.seconds + 0.02);
  };

  const getNotes = (event: RunEvent, caught: number): Note[] => {
    if (event === "jump")
      return [{ wave: "triangle", from: 190, until: 430, seconds: 0.16, loudness: 0.22, delay: 0 }];
    if (event === "land")
      return [{ wave: "sine", from: 130, until: 55, seconds: 0.11, loudness: 0.35, delay: 0 }];
    if (event === "turn")
      return [{ wave: "sine", from: 150, until: 260, seconds: 0.14, loudness: 0.1, delay: 0 }];
    if (event === "fall")
      return [
        { wave: "triangle", from: 420, until: 45, seconds: 0.95, loudness: 0.3, delay: 0 },
        { wave: "sine", from: 90, until: 32, seconds: 1.1, loudness: 0.45, delay: 0.1 },
      ];
    const step = 36 + SCALE[caught % 5] + 12 * (Math.floor(caught / 5) % 2);
    return [0, 7, 12].map((interval, index) => ({
      wave: "triangle",
      from: getPitch(step + interval),
      until: getPitch(step + interval),
      seconds: 0.28,
      loudness: 0.2,
      delay: index * 0.055,
    }));
  };

  return {
    play: (event: RunEvent, caught: number) => {
      for (const note of getNotes(event, caught)) playNote(note, output, context.currentTime);
    },
    keepBeat: (distance: number) => {
      nextBeatAt = Math.max(nextBeatAt, context.currentTime);
      while (nextBeatAt < context.currentTime + LOOKAHEAD_SECONDS) {
        const pitch = getPitch(BASS[beat % BASS.length]);
        playNote(
          { wave: "sawtooth", from: pitch, until: pitch, seconds: 0.17, loudness: 0.16, delay: 0 },
          bassFilter,
          nextBeatAt,
        );
        if (beat % 4 === 0)
          playNote(
            { wave: "sine", from: 120, until: 42, seconds: 0.16, loudness: 0.4, delay: 0 },
            output,
            nextBeatAt,
          );
        beat++;
        nextBeatAt += BEAT_METERS / getSpeed(distance);
      }
    },
    setMuted: (isMuted: boolean) => {
      output.gain.setTargetAtTime(isMuted ? 0 : VOLUME, context.currentTime, 0.02);
    },
    resume: () => void context.resume(),
    close: () => void context.close(),
  };
};
