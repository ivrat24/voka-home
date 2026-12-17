const OCTAVES = 3;
const START_MIDI = 48;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const WHITE_OFFSETS = [0, 2, 4, 5, 7, 9, 11];
const BLACK_OFFSETS = [1, 3, 6, 8, 10];
const BLACK_WHITE_POS = { 1: 0, 3: 1, 6: 3, 8: 4, 10: 5 };

let audioCtx = null;

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function buildKeyboardLayout() {
  const whiteKeys = [];
  const blackKeys = [];

  for (let octave = 0; octave < OCTAVES; octave += 1) {
    const baseMidi = START_MIDI + octave * 12;
    const octaveWhiteStart = whiteKeys.length;

    WHITE_OFFSETS.forEach((offset) => {
      const midi = baseMidi + offset;
      whiteKeys.push({
        label: NOTE_NAMES[offset],
        freq: midiToFreq(midi),
        midi,
      });
    });

    BLACK_OFFSETS.forEach((offset) => {
      const midi = baseMidi + offset;
      blackKeys.push({
        label: NOTE_NAMES[offset],
        freq: midiToFreq(midi),
        midi,
        pos: octaveWhiteStart + BLACK_WHITE_POS[offset],
      });
    });
  }

  const topMidi = START_MIDI + OCTAVES * 12;
  whiteKeys.push({
    label: "C",
    freq: midiToFreq(topMidi),
    midi: topMidi,
  });

  return { whiteKeys, blackKeys, whiteCount: whiteKeys.length };
}

export function resetArrangeInstrumentBoards() {
  const board = document.getElementById("keyboard-piano");
  board?.replaceChildren();
}

export function initArrangeInstruments() {
  const board = document.getElementById("keyboard-piano");
  if (!board || board.querySelector(".piano-keys")) return;
  const { whiteKeys, blackKeys, whiteCount } = buildKeyboardLayout();
  board.classList.remove("is-loading");
  board.innerHTML = `
    <div class="piano-keys" id="keyboard-piano-keys" style="--white-count: ${whiteCount}">
      <div class="piano-whites"></div>
      <div class="piano-blacks"></div>
    </div>
  `;
  const keys = board.querySelector(".piano-keys");
  const whites = keys.querySelector(".piano-whites");
  const blacks = keys.querySelector(".piano-blacks");
  for (const key of [...whiteKeys, ...blackKeys]) {
    const black = key.pos !== undefined;
    const label = key.label + (Math.floor(key.midi / 12) - 1);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = black ? "piano-key piano-key--black" : "piano-key piano-key--white";
    btn.dataset.value = String(key.freq);
    btn.setAttribute("aria-label", "钢琴 " + label);
    btn.title = label;
    if (black) {
      btn.style.setProperty("--black-index", String(key.pos));
    } else {
      const span = document.createElement("span");
      span.className = "piano-key-label";
      span.textContent = key.label === "C" ? label : key.label;
      btn.append(span);
    }
    (black ? blacks : whites).append(btn);
  }
  bindKeyInteraction(keys);
}

function bindKeyInteraction(root) {
  const active = new Map();
  const attacks = new Map();

  function fadeIfReleased(key) {
    if (!attacks.has(key) && ![...active.values()].includes(key)) {
      key.classList.remove("is-active");
    }
  }

  function strike(key) {
    // Keep even a quick tap visible for a few frames. Never delay the sound.
    key.classList.add("is-active");
    clearTimeout(attacks.get(key));
    attacks.set(key, setTimeout(() => {
      attacks.delete(key);
      fadeIfReleased(key);
    }, 65));
    playPiano(Number(key.dataset.value));
  }

  function release(event) {
    const key = active.get(event.pointerId);
    active.delete(event.pointerId);
    if (key) fadeIfReleased(key);
  }

  function move(event) {
    if (!root.hasPointerCapture(event.pointerId)) return;
    const key = document.elementFromPoint(event.clientX, event.clientY)?.closest(".piano-key");
    if (active.get(event.pointerId) === key) return;
    release(event);
    if (!key || !root.contains(key)) return;
    active.set(event.pointerId, key);
    strike(key);
  }

  // Native Enter, Space and assistive activation have no pointerdown.
  root.addEventListener("click", (event) => {
    const key = event.target.closest(".piano-key");
    if (event.detail === 0 && key) strike(key);
  });
  root.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    root.setPointerCapture(event.pointerId);
    move(event);
  });
  root.addEventListener("pointermove", move);
  root.addEventListener("pointerup", release);
  root.addEventListener("pointercancel", release);
  root.addEventListener("lostpointercapture", release);
}

function getAudioContext() {
  if (!audioCtx) {
    audioCtx = new AudioContext();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playPiano(freq) {
  const ctx = getAudioContext();
  const now = ctx.currentTime;
  const duration = 2.4;

  const osc = ctx.createOscillator();
  const harmonic = ctx.createOscillator();
  const gain = ctx.createGain();
  const harmonicGain = ctx.createGain();

  osc.type = "triangle";
  harmonic.type = "sine";
  osc.frequency.setValueAtTime(freq, now);
  harmonic.frequency.setValueAtTime(freq * 2, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.24, now + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.11, now + 0.35);
  gain.gain.exponentialRampToValueAtTime(0.045, now + 1.1);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  harmonicGain.gain.setValueAtTime(0.0001, now);
  harmonicGain.gain.exponentialRampToValueAtTime(0.07, now + 0.02);
  harmonicGain.gain.exponentialRampToValueAtTime(0.0001, now + duration * 0.72);

  osc.connect(gain);
  harmonic.connect(harmonicGain);
  gain.connect(ctx.destination);
  harmonicGain.connect(ctx.destination);

  osc.start(now);
  harmonic.start(now);
  osc.stop(now + duration + 0.08);
  harmonic.stop(now + duration + 0.08);
}
