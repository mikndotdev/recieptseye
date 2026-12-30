// decision3.mp3 by 効果音ラボ (https://soundeffect-lab.info), which allows use in apps.
import url from "./shutter.mp3";

// Unlike an <audio> element, this may play without a tap for each sound, once
// the first tap has allowed it.
const context = new AudioContext();
const sound = fetch(url)
  .then((response) => response.arrayBuffer())
  .then((bytes) => context.decodeAudioData(bytes));
// Photos matter more than the sound, so it just stays silent when it can't load.
sound.catch(() => {});

document.addEventListener("click", () => context.resume().catch(() => {}));

export async function playShutter() {
  const source = context.createBufferSource();
  source.buffer = await sound.catch(() => null);
  source.connect(context.destination);
  source.start();
}
