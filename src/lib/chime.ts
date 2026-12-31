/** Two short notes, made on the spot so that no sound file has to be loaded. */
export function chime(): void {
  try {
    const audio = new AudioContext();
    const at = audio.currentTime + 0.05;
    [659.25, 987.77].forEach((pitch, i) => {
      const note = audio.createOscillator();
      const volume = audio.createGain();
      const from = at + i * 0.16;
      note.frequency.value = pitch;
      volume.gain.setValueAtTime(0, from);
      volume.gain.linearRampToValueAtTime(0.22, from + 0.02);
      volume.gain.exponentialRampToValueAtTime(0.001, from + 0.7);
      note.connect(volume).connect(audio.destination);
      note.start(from);
      note.stop(from + 0.75);
    });
    setTimeout(() => void audio.close(), 1_500);
  } catch {
    // No sound here. The tab's title and the notification still say it.
  }
}
