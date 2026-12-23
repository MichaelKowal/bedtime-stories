'use strict';

const MAX_FILE_BYTES = 20 * 1024 * 1024; // Keep in step with Code.gs.
const MAX_RECORDING_MS = 20 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5 * 60 * 1000;
const COUNTDOWN_SECONDS = 3;

// Best first. MP4/AAC plays almost everywhere, so WebM is the fallback.
const RECORDING_TYPES = [
  'audio/mp4;codecs=mp4a.40.2',
  'audio/webm;codecs=opus',
  'audio/mp4',
  'audio/webm',
  'audio/ogg;codecs=opus',
];

const EXTENSIONS = [
  'm4a', 'mp4', 'mp3', 'aac', 'wav', 'webm', 'ogg', 'oga',
  'opus', 'flac', 'aif', 'aiff', 'caf', 'amr', '3gp',
];

const EXTENSION_BY_TYPE = {
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/aiff': 'aiff',
  'audio/x-aiff': 'aiff',
  'audio/x-caf': 'caf',
  'audio/amr': 'amr',
  'audio/3gpp': '3gp',
};

const SEND_ERRORS = {
  limit: "We've had a lot of stories today and can't take more until tomorrow. Save a copy and send it then.",
  size: 'This recording is too big to send. Save a copy and share it with us another way.',
  type: "We can't accept this kind of audio file. Try an M4A or MP3 file.",
  setup: "This site isn't connected yet, so your story can't be sent. Save a copy for now.",
  other: "Your story didn't send, but it's still here. Check your connection and try again.",
};

const uploadUrl = ((window.STORY_CONFIG && window.STORY_CONFIG.uploadUrl) || '').trim();
const $ = (id) => document.getElementById(id);

const ui = {
  recordButton: $('record-button'),
  uploadButton: $('upload-button'),
  fileInput: $('file-input'),
  startMessage: $('start-message'),
  voice: $('voice'),
  timer: $('timer'),
  recordingHint: $('recording-hint'),
  pauseButton: $('pause-button'),
  stopButton: $('stop-button'),
  cancelButton: $('cancel-button'),
  reviewNote: $('review-note'),
  player: $('player'),
  playerControls: createPlayer($('player')), // In player.js.
  form: $('story-form'),
  book: $('book'),
  bookNote: $('book-note'),
  author: $('author'),
  reader: $('reader'),
  codeField: $('code-field'),
  code: $('code'),
  sendButton: $('send-button'),
  progress: $('progress'),
  sendStatus: $('send-status'),
  sendError: $('send-error'),
  sendErrorText: $('send-error-text'),
  saveCopy: $('save-copy'),
  discardButton: $('discard-button'),
  thanksText: $('thanks-text'),
  againButton: $('again-button'),
  ask: $('ask'),
  askTitle: $('ask-title'),
  askText: $('ask-text'),
  askKeep: $('ask-keep'),
};

let session = null; // The recording in progress.
let story = null; // The audio being reviewed: { id, blob, extension, url }.
let sending = false;

/* ---------- Steps and messages ---------- */

function currentStep() {
  return document.body.dataset.step;
}

function showStep(step) {
  if (ui.ask.open) ui.ask.close(); // The question no longer applies.
  document.body.dataset.step = step;
  document.querySelectorAll('[data-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.panel !== step;
  });
  const pageColor = getComputedStyle(document.body).getPropertyValue('--page').trim();
  document.querySelector('meta[name="theme-color"]').content = pageColor;
  window.scrollTo(0, 0);
  document.querySelector(`[data-panel="${step}"] h1`).focus({ preventScroll: true });
}

function setMessage(element, text) {
  element.textContent = text || '';
  element.hidden = !text;
}

/** Asks before deleting. Resolves to true only if they choose to delete. */
function askToDelete({ title, text, keepLabel }) {
  ui.askTitle.textContent = title;
  ui.askText.textContent = text;
  ui.askKeep.textContent = keepLabel;
  ui.ask.returnValue = ''; // Escape leaves this alone, so clear the last answer.
  return new Promise((resolve) => {
    ui.ask.addEventListener('close', () => resolve(ui.ask.returnValue === 'delete'), { once: true });
    ui.ask.showModal();
  });
}

function goToStart(message) {
  clearStory();
  showStep('start');
  setMessage(ui.startMessage, message);
  loadShelf(); // In shelf.js. Picks up stories sent since the last look.
}

// Storage can be blocked in private browsing. The site works without it.
function remember(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (error) { /* Not essential. */ }
}

function recall(key) {
  try {
    return localStorage.getItem(key) || '';
  } catch (error) {
    return '';
  }
}

function saveFamilyCode(code) {
  familyCode = code;
  remember('code', code);
}

/* ---------- Recording ---------- */

function pickRecordingType() {
  return RECORDING_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

function microphoneMessage(error) {
  if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
    return "We can't use your microphone. Allow it in your browser settings and try again. If you opened this from a chat app, open the link in Safari or Chrome instead.";
  }
  if (error.name === 'NotFoundError') {
    return "We couldn't find a microphone. You can upload an audio file instead.";
  }
  return "The microphone didn't start. Close other apps that might be using it and try again, or upload an audio file.";
}

async function startRecording() {
  setMessage(ui.startMessage, '');

  // Browsers hide the microphone from pages that aren't on https or localhost.
  if (!window.isSecureContext) {
    setMessage(
      ui.startMessage,
      'Recording only works on a secure page. Open this site with https:// at the start of the address, or upload an audio file.'
    );
    return;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    setMessage(
      ui.startMessage,
      "This browser can't record audio. Open the link in Safari or Chrome, or upload an audio file."
    );
    return;
  }

  ui.recordButton.disabled = true;
  ui.uploadButton.disabled = true;
  let stream = null;

  try {
    // These features are tuned for calls. They adjust as you start talking, which
    // can make the first words quiet, so record the plain microphone sound.
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const mimeType = pickRecordingType();
    const options = { audioBitsPerSecond: 64000 };
    if (mimeType) options.mimeType = mimeType;
    const recorder = new MediaRecorder(stream, options);

    session = {
      stream,
      recorder,
      chunks: [],
      started: false, // False during the countdown.
      elapsedBefore: 0,
      resumedAt: 0,
      cancelled: false,
      note: '',
      timerId: 0,
      frameId: 0,
      audioContext: null,
      wakeLock: null,
    };

    recorder.addEventListener('dataavailable', (event) => {
      if (event.data && event.data.size > 0) session.chunks.push(event.data);
    });
    recorder.addEventListener('stop', finishRecording, { once: true });

    // A phone call or another app can take the microphone away.
    const track = stream.getAudioTracks()[0];
    track.addEventListener('mute', () => {
      pauseRecording('Your phone paused the microphone. Tap Resume to carry on.');
    });
    track.addEventListener('ended', () => {
      if (session && !session.cancelled) {
        session.note = 'The microphone stopped early. Check that you have the whole story.';
      }
      stopRecording();
    });
  } catch (error) {
    if (stream) stream.getTracks().forEach((track) => track.stop());
    session = null;
    setMessage(ui.startMessage, microphoneMessage(error));
    return;
  } finally {
    ui.recordButton.disabled = false;
    ui.uploadButton.disabled = false;
  }

  updateRecordingControls('Recording starts after the countdown.');
  showStep('recording');
  startLevelMeter(session);
  keepScreenOn(session);
  countDown(session, COUNTDOWN_SECONDS);
}

/** Microphones can take a second or two to reach full volume, so wait first. */
function countDown(active, secondsLeft) {
  if (session !== active) return;
  if (secondsLeft > 0) {
    ui.timer.textContent = String(secondsLeft);
    active.timerId = setTimeout(() => countDown(active, secondsLeft - 1), 1000);
    return;
  }

  try {
    active.recorder.start();
  } catch (error) {
    session = null;
    releaseMicrophone(active);
    goToStart(microphoneMessage(error));
    return;
  }
  active.started = true;
  active.resumedAt = performance.now();
  active.timerId = setInterval(updateTimer, 250);
  updateTimer();
  updateRecordingControls('Say the title, then start reading. Keep this page open.');
}

function elapsedMs() {
  if (!session) return 0;
  const running = session.recorder.state === 'recording' ? performance.now() - session.resumedAt : 0;
  return session.elapsedBefore + running;
}

function formatTime(ms) {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function updateTimer() {
  const elapsed = elapsedMs();
  ui.timer.textContent = formatTime(elapsed);
  if (session && elapsed >= MAX_RECORDING_MS) {
    session.note = 'Recordings stop at 20 minutes. If there is more to read, send this one and record a second part.';
    stopRecording();
  }
}

function updateRecordingControls(hint) {
  const paused = Boolean(session) && session.recorder.state === 'paused';
  const waiting = Boolean(session) && !session.started;
  $('recording-title').textContent = waiting ? 'Get ready' : paused ? 'Paused' : 'Recording';
  ui.pauseButton.disabled = waiting;
  ui.stopButton.disabled = waiting;
  ui.pauseButton.textContent = paused ? 'Resume' : 'Pause';
  ui.voice.classList.toggle('is-paused', paused);
  ui.recordingHint.textContent = hint;
}

function pauseRecording(hint) {
  if (!session || session.recorder.state !== 'recording') return;
  session.elapsedBefore = elapsedMs();
  session.recorder.pause();
  updateTimer();
  updateRecordingControls(hint);
}

function resumeRecording() {
  if (!session || session.recorder.state !== 'paused') return;
  session.recorder.resume();
  session.resumedAt = performance.now();
  if (session.audioContext) session.audioContext.resume().catch(() => {});
  updateRecordingControls('Carry on reading. Keep this page open.');
}

function stopRecording() {
  if (!session) return;
  if (session.recorder.state !== 'inactive') {
    session.recorder.stop();
  } else if (!session.started) {
    finishRecording(); // Still counting down, so there is no recorder to stop.
  }
}

function releaseMicrophone(finished) {
  clearTimeout(finished.timerId); // Also clears intervals.
  cancelAnimationFrame(finished.frameId);
  finished.stream.getTracks().forEach((track) => track.stop());
  if (finished.audioContext) finished.audioContext.close().catch(() => {});
  if (finished.wakeLock) finished.wakeLock.release().catch(() => {});
}

/** Runs when the recorder stops for any reason, including an interruption. */
function finishRecording() {
  const finished = session;
  session = null;
  if (!finished) return;
  releaseMicrophone(finished);

  if (finished.cancelled) {
    goToStart();
    return;
  }

  const type = finished.recorder.mimeType || (finished.chunks[0] && finished.chunks[0].type) || 'audio/mp4';
  const blob = new Blob(finished.chunks, { type });
  if (blob.size === 0) {
    goToStart('That recording came out empty. Check your microphone and try again.');
    return;
  }
  const extension = EXTENSION_BY_TYPE[type.split(';')[0].trim().toLowerCase()] || 'webm';
  reviewStory(blob, extension, finished.note);
}

function startLevelMeter(active) {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  try {
    const context = new AudioContextClass();
    active.audioContext = context;
    context.resume().catch(() => {});
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(active.stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    let level = 0;

    const draw = () => {
      if (session !== active) return;
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
      const loudness = Math.min(1, Math.sqrt(sum / samples.length) * 8);
      const target = active.recorder.state === 'paused' ? 0 : loudness;
      level += (target - level) * 0.25;
      ui.voice.style.setProperty('--level', level.toFixed(3));
      active.frameId = requestAnimationFrame(draw);
    };
    draw();
  } catch (error) {
    console.warn('The level meter is unavailable:', error);
  }
}

/** Phones stop recording when the screen locks, so keep it awake. */
async function keepScreenOn(active) {
  if (!navigator.wakeLock) return;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (session === active) {
      active.wakeLock = lock;
    } else {
      lock.release().catch(() => {});
    }
  } catch (error) { /* Not essential, and refused on low battery. */ }
}

/* ---------- Uploading a file ---------- */

function chooseFile(file) {
  if (!file) return;
  const nameExtension = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : '';
  const extension = EXTENSIONS.includes(nameExtension)
    ? nameExtension
    : EXTENSION_BY_TYPE[file.type.toLowerCase()];

  if (!extension) {
    setMessage(ui.startMessage, "That doesn't look like an audio file we can use. Try an M4A or MP3 file.");
  } else if (file.size === 0) {
    setMessage(ui.startMessage, 'That file is empty. Choose another one.');
  } else if (file.size > MAX_FILE_BYTES) {
    setMessage(ui.startMessage, 'That file is over 20 MB. Try a shorter recording, or an M4A or MP3 version.');
  } else {
    reviewStory(file, extension);
  }
}

/* ---------- Review and send ---------- */

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function clearStory() {
  ui.player.pause();
  ui.player.removeAttribute('src');
  ui.player.load();
  if (story) URL.revokeObjectURL(story.url);
  story = null;
}

function reviewStory(blob, extension, note) {
  clearStory();
  story = { id: newId(), blob, extension, url: URL.createObjectURL(blob) };
  ui.player.src = story.url;
  ui.playerControls.hidden = false;

  ui.book.value = '';
  ui.author.value = '';
  ui.reader.value = recall('reader');
  ui.code.value = familyCode;
  updateBookNote();
  [ui.book, ui.reader, ui.code].forEach((input) => setFieldError(input, false));
  setMessage(ui.startMessage, '');
  setMessage(ui.reviewNote, note);
  ui.sendError.hidden = true;
  ui.sendStatus.textContent = '';
  showStep('review');
}

/** Chrome doesn't know how long a fresh recording is until it seeks to the end. */
function fixDuration(player, ready = () => {}) {
  if (player.duration !== Infinity) {
    ready();
    return;
  }
  player.addEventListener('timeupdate', () => {
    player.currentTime = 0;
    ready();
  }, { once: true });
  player.currentTime = 1e101;
}

function setFieldError(input, invalid) {
  input.setAttribute('aria-invalid', String(invalid));
  $(`${input.id}-error`).hidden = !invalid;
}

/** Says so if the book is already on the shelf. People can still send theirs. */
function updateBookNote() {
  const matches = storiesTitled(ui.book.value); // In shelf.js.
  const readers = [...new Set(matches.map((item) => item.reader).filter(Boolean))];
  let note = '';
  if (readers.length) {
    const names = new Intl.ListFormat('en').format(readers);
    note = `${names} already read this one. You can still send yours.`;
  } else if (matches.length) {
    note = 'This book is already on the shelf. You can still send yours.';
  }
  // Screen readers announce every change, so skip the ones that change nothing.
  if (ui.bookNote.textContent !== note) setMessage(ui.bookNote, note);
}

function setSending(isSending) {
  sending = isSending;
  [ui.sendButton, ui.book, ui.author, ui.reader, ui.code, ui.discardButton].forEach((control) => {
    control.disabled = isSending;
  });
  ui.sendButton.textContent = isSending ? 'Sending…' : 'Send story';
  ui.progress.hidden = !isSending;
  ui.sendStatus.textContent = isSending ? 'Keep this page open. Longer stories can take a minute or two.' : '';
}

function showSendError(code) {
  ui.sendErrorText.textContent = SEND_ERRORS[code] || SEND_ERRORS.other;
  const name = (ui.book.value.trim() || 'My story').replace(/[\\/:*?"<>|]+/g, ' ');
  ui.saveCopy.href = story.url;
  ui.saveCopy.download = `${name}.${story.extension}`;
  ui.saveCopy.hidden = false;
  ui.sendError.hidden = false;
  ui.sendError.scrollIntoView({ block: 'nearest' });
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Sends a request to the Google script and returns its reply. */
async function callScript(request) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    // Apps Script can't answer a CORS preflight. Plain text avoids triggering one.
    const response = await fetch(uploadUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(request),
      signal: controller.signal,
    });
    return await response.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

async function sendStory(event) {
  event.preventDefault();
  if (sending || !story) return;

  const book = ui.book.value.trim();
  const author = ui.author.value.trim();
  const reader = ui.reader.value.trim();
  const code = ui.code.value.trim();
  const codeNeeded = !ui.codeField.hidden;

  setFieldError(ui.book, !book);
  setFieldError(ui.reader, !reader);
  setFieldError(ui.code, codeNeeded && !code);
  const firstInvalid = [ui.book, ui.reader, ui.code].find(
    (input) => input.getAttribute('aria-invalid') === 'true'
  );
  if (firstInvalid) {
    firstInvalid.focus();
    return;
  }

  ui.sendError.hidden = true;
  if (!uploadUrl) {
    showSendError('setup');
    return;
  }
  if (story.blob.size > MAX_FILE_BYTES) {
    showSendError('size');
    return;
  }

  ui.player.pause();
  setSending(true);
  let result;
  try {
    result = await callScript({
      action: 'upload',
      id: story.id,
      book,
      author,
      reader,
      code,
      extension: story.extension,
      audio: await toBase64(story.blob),
    });
  } catch (error) {
    console.error('Upload failed:', error);
    result = { ok: false, error: 'other' };
  }
  setSending(false);

  if (result.ok) {
    remember('reader', reader);
    if (code) saveFamilyCode(code);
    clearStory();
    ui.thanksText.textContent = `Thank you, ${reader}. We have your recording of “${book}”.`;
    showStep('thanks');
  } else if (result.error === 'code') {
    ui.codeField.hidden = false;
    setFieldError(ui.code, true);
    ui.code.focus();
  } else {
    showSendError(result.error);
  }
}

/* ---------- Events ---------- */

ui.recordButton.addEventListener('click', startRecording);
ui.uploadButton.addEventListener('click', () => ui.fileInput.click());
ui.fileInput.addEventListener('change', () => {
  const file = ui.fileInput.files[0];
  chooseFile(file);
  ui.fileInput.value = ''; // Lets the same file be chosen again.
});

ui.pauseButton.addEventListener('click', () => {
  if (session && session.recorder.state === 'paused') {
    resumeRecording();
  } else {
    pauseRecording('Take your time. Tap Resume when you are ready.');
  }
});
ui.stopButton.addEventListener('click', stopRecording);
ui.cancelButton.addEventListener('click', async () => {
  const active = session;
  if (!active) return;

  if (active.started) {
    // Don't record the silence while they decide.
    const wasRecording = active.recorder.state === 'recording';
    pauseRecording('Paused while you decide.');
    const shouldDelete = await askToDelete({
      title: 'Delete this recording?',
      text: "You'll lose what you've read so far.",
      keepLabel: 'Keep recording',
    });
    // The recording may have ended while the question was open.
    if (session !== active) return;
    if (!shouldDelete) {
      if (wasRecording) resumeRecording();
      return;
    }
  }

  active.cancelled = true;
  stopRecording();
});

ui.player.addEventListener('loadedmetadata', () => fixDuration(ui.player));
ui.player.addEventListener('error', () => {
  if (story && ui.player.hasAttribute('src')) {
    ui.playerControls.hidden = true;
    setMessage(ui.reviewNote, "This browser can't play this file, but you can still send it.");
  }
});

ui.form.addEventListener('submit', sendStory);
[ui.book, ui.reader, ui.code].forEach((input) => {
  input.addEventListener('input', () => setFieldError(input, false));
});
ui.book.addEventListener('input', updateBookNote);
ui.discardButton.addEventListener('click', async () => {
  ui.player.pause();
  const shouldDelete = await askToDelete({
    title: 'Delete this story?',
    text: "It hasn't been sent yet, so you'll need to start over.",
    keepLabel: 'Keep it',
  });
  if (shouldDelete) goToStart();
});
ui.againButton.addEventListener('click', () => goToStart());

document.addEventListener('visibilitychange', () => {
  // The browser drops the screen lock when the page is hidden.
  if (document.visibilityState === 'visible' && session) keepScreenOn(session);
});

window.addEventListener('beforeunload', (event) => {
  if (session || story) {
    event.preventDefault();
    event.returnValue = '';
  }
});

// Drag and drop, for desktop.
document.addEventListener('dragover', (event) => {
  event.preventDefault();
  document.body.classList.toggle('is-dropping', currentStep() === 'start');
});
document.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) document.body.classList.remove('is-dropping');
});
document.addEventListener('drop', (event) => {
  event.preventDefault();
  document.body.classList.remove('is-dropping');
  if (currentStep() === 'start' && !ui.recordButton.disabled) chooseFile(event.dataTransfer.files[0]);
});

/* ---------- Setup ---------- */

// A link ending in #code=something fills in the family code for people.
// #family-code=something works too.
const linkOptions = new URLSearchParams(window.location.hash.slice(1));
const linkCode = (linkOptions.get('code') || linkOptions.get('family-code') || '').trim();
let familyCode = linkCode || recall('code');
if (linkCode) remember('code', linkCode);

$('setup-banner').hidden = Boolean(uploadUrl);
