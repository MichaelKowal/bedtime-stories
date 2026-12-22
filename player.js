"use strict";

// The big-button audio player, used for checking a new recording and for
// listening to a book. Its markup is the player-template in index.html.

const SKIP_SECONDS = 10; // Matches the button labels in index.html.
const ARROW_KEY_SECONDS = 5;

/**
 * Adds player controls after an audio element and keeps the two in step.
 * Returns the controls so they can be shown and hidden.
 */
function createPlayer(audio) {
  const template = document.getElementById("player-template");
  const controls = template.content.firstElementChild.cloneNode(true);
  const playButton = controls.querySelector(".player-play");
  const slider = controls.querySelector(".player-slider");
  const timeNow = controls.querySelector(".player-now");
  const timeLength = controls.querySelector(".player-length");
  let isSeeking = false; // True while the slider is being dragged.

  /** Length in seconds, or 0 until the browser has worked it out. */
  function audioLength() {
    return Number.isFinite(audio.duration) ? audio.duration : 0;
  }

  /** Makes the buttons, slider and times match the audio. */
  function update() {
    const length = audioLength();
    playButton.classList.toggle("is-playing", !audio.paused);
    playButton.setAttribute("aria-label", audio.paused ? "Play" : "Pause");

    slider.disabled = length === 0;
    slider.max = length || 1;
    if (!isSeeking) slider.value = length ? audio.currentTime : 0;
    const position = Number(slider.value);
    const played = length ? (position / length) * 100 : 0;
    slider.style.setProperty("--played", `${played}%`);

    const now = formatTime(position * 1000); // In app.js.
    const total = formatTime(length * 1000);
    slider.setAttribute("aria-valuetext", `${now} of ${total}`);
    timeNow.textContent = now;
    timeLength.textContent = total;
  }

  function skip(seconds) {
    const target = audio.currentTime + seconds;
    audio.currentTime = Math.min(audioLength(), Math.max(0, target));
  }

  playButton.addEventListener("click", () => {
    if (audio.paused) {
      audio.play().catch(() => {}); // The audio's error event covers failures.
    } else {
      audio.pause();
    }
  });
  controls
    .querySelector(".player-back")
    .addEventListener("click", () => skip(-SKIP_SECONDS));
  controls
    .querySelector(".player-forward")
    .addEventListener("click", () => skip(SKIP_SECONDS));

  slider.addEventListener("input", () => {
    isSeeking = true;
    audio.currentTime = Number(slider.value);
    update();
  });
  slider.addEventListener("change", () => {
    isSeeking = false;
  });
  slider.addEventListener("keydown", (event) => {
    // The slider's own steps are tiny, so make the arrow keys useful.
    const forward = event.key === "ArrowRight" || event.key === "ArrowUp";
    const back = event.key === "ArrowLeft" || event.key === "ArrowDown";
    if (!forward && !back) return;
    event.preventDefault();
    skip(forward ? ARROW_KEY_SECONDS : -ARROW_KEY_SECONDS);
  });

  // Fires when the audio is cleared or replaced, even in the middle of a drag.
  audio.addEventListener("emptied", () => {
    isSeeking = false;
    update();
  });
  ["play", "pause", "ended", "timeupdate", "seeked", "durationchange"].forEach(
    (name) => audio.addEventListener(name, update),
  );

  audio.after(controls);
  return controls;
}
