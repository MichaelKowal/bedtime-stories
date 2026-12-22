'use strict';

// The bookshelf. Uses the helpers and family code from app.js.

const COVERS = [
  { cover: 'var(--red)', text: 'var(--paper)' },
  { cover: 'var(--yellow)', text: 'var(--ink)' },
  { cover: 'var(--blue)', text: 'var(--paper)' },
  { cover: 'var(--green)', text: 'var(--ink)' },
  { cover: 'var(--coral)', text: 'var(--ink)' },
  { cover: 'var(--ink)', text: 'var(--paper)' },
];

// Shown only until config.js has an upload URL, so you can see how it looks.
const SAMPLE_STORIES = [
  ['Goodnight Moon', 'Grandma'],
  ['The Very Hungry Caterpillar', 'Uncle Joe'],
  ['Corduroy', 'Aunt Maya'],
  ['Where the Wild Things Are', 'Grandpa'],
  ['Blueberries for Sal', 'Sam'],
  ['If You Give a Mouse a Cookie', 'Priya'],
  ['Madeline', 'Grandma'],
  ['The Snowy Day', 'Uncle Joe'],
].map(([book, reader], index) => ({ id: `sample-${index}`, book, reader, date: '' }));

const SHELF_ERRORS = {
  locked: "The bookshelf isn't open yet. It needs a family code in the Google script's settings first.",
  gone: 'This story is no longer on the shelf.',
  size: 'This recording is too big to play here.',
  other: "The story didn't load. Check your connection, then close the book and try again.",
};

const shelfUi = {
  status: $('shelf-status'),
  codeForm: $('shelf-code-form'),
  code: $('shelf-code'),
  retry: $('shelf-retry'),
  list: $('shelf'),
  book: $('open-book'),
  bookTitle: $('open-book-title'),
  bookReader: $('open-book-reader'),
  bookStatus: $('open-book-status'),
  bookProgress: $('open-book-progress'),
  player: $('open-book-player'),
};

const loadedAudio = new Map(); // Story id to audio URL, so replays are instant.
let openStoryId = null;

/* ---------- The shelf ---------- */

function openShelf() {
  showStep('shelf');
  loadShelf();
}

async function loadShelf() {
  shelfUi.codeForm.hidden = true;
  shelfUi.retry.hidden = true;
  shelfUi.list.hidden = true;

  if (!uploadUrl) {
    shelfUi.status.textContent = 'These are sample books. Real stories appear once the site is connected.';
    showBooks(SAMPLE_STORIES);
    return;
  }
  if (!familyCode) {
    askForCode(false);
    return;
  }

  shelfUi.status.textContent = 'Getting the books…';
  let result;
  try {
    result = await callScript({ action: 'list', code: familyCode });
  } catch (error) {
    console.error('Could not load the bookshelf:', error);
    result = { ok: false, error: 'other' };
  }

  if (result.ok && Array.isArray(result.stories)) {
    shelfUi.status.textContent = result.stories.length
      ? 'Tap a book to hear it.'
      : 'The shelf is empty. Go back and record the first story.';
    showBooks(result.stories);
  } else if (result.error === 'code') {
    askForCode(true);
  } else if (result.error === 'locked') {
    shelfUi.status.textContent = SHELF_ERRORS.locked;
  } else {
    shelfUi.status.textContent = "The bookshelf didn't load. Check your connection and try again.";
    shelfUi.retry.hidden = false;
  }
}

function askForCode(wasWrong) {
  shelfUi.status.textContent = 'This shelf is just for family. Enter the code to open it.';
  shelfUi.code.value = wasWrong ? familyCode : '';
  setFieldError(shelfUi.code, wasWrong);
  shelfUi.codeForm.hidden = false;
  if (currentStep() === 'shelf') shelfUi.code.focus();
}

/** Turns an id into a number, so a book looks the same on every visit. */
function numberFrom(text) {
  let number = 7;
  for (const character of text) number = (number * 31 + character.charCodeAt(0)) >>> 0;
  return number;
}

function showBooks(stories) {
  let previousCover = -1;
  const books = stories.map((item) => {
    const number = numberFrom(item.id);
    let coverIndex = number % COVERS.length;
    if (coverIndex === previousCover) coverIndex = (coverIndex + 1) % COVERS.length;
    previousCover = coverIndex;
    return makeBook(item, COVERS[coverIndex], number);
  });
  shelfUi.list.replaceChildren(...books);
  shelfUi.list.hidden = books.length === 0;
}

function makeBook(item, colors, number) {
  const title = item.book.length > 46 ? `${item.book.slice(0, 45).trim()}…` : item.book;
  const lines = Math.min(4, Math.ceil(title.length / 13));

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'spine';
  button.setAttribute('aria-label', item.reader ? `${item.book}, read by ${item.reader}` : item.book);
  button.style.setProperty('--cover', colors.cover);
  button.style.setProperty('--cover-text', colors.text);
  button.style.setProperty('--spine-width', `${40 + lines * 21}px`);
  button.style.setProperty('--spine-height', `${196 + (number % 4) * 9}px`);

  const text = document.createElement('span');
  text.className = 'spine-text';
  const titleText = document.createElement('span');
  titleText.className = 'spine-title';
  titleText.textContent = title;
  const readerText = document.createElement('span');
  readerText.className = 'spine-reader';
  readerText.textContent = item.reader;
  text.append(titleText, readerText);
  button.append(text);
  button.addEventListener('click', () => openBook(item, colors));

  const listItem = document.createElement('li');
  listItem.append(button);
  return listItem;
}

/* ---------- One open book ---------- */

function formatDate(date) {
  const parsed = new Date(date);
  if (!date || Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
}

function setBookStatus(text, loading) {
  shelfUi.bookStatus.textContent = text;
  shelfUi.bookStatus.hidden = !text;
  shelfUi.bookProgress.hidden = !loading;
}

async function openBook(item, colors) {
  openStoryId = item.id;
  shelfUi.book.style.setProperty('--cover', colors.cover);
  shelfUi.bookTitle.textContent = item.book;
  shelfUi.bookReader.textContent = [item.reader && `Read by ${item.reader}`, formatDate(item.date)]
    .filter(Boolean)
    .join(', ');
  shelfUi.player.hidden = true;
  shelfUi.book.showModal();

  if (!uploadUrl) {
    setBookStatus("This is a sample book, so there's nothing to play yet.", false);
    return;
  }

  if (!loadedAudio.has(item.id)) {
    setBookStatus('Getting the story. Longer ones can take a little while.', true);
    let result;
    try {
      result = await callScript({ action: 'audio', code: familyCode, id: item.id });
      if (result.ok) loadedAudio.set(item.id, audioUrl(result.audio, result.type));
    } catch (error) {
      console.error('Could not load the story:', error);
      result = { ok: false, error: 'other' };
    }
    // The book may have been closed, or another opened, while this loaded.
    if (openStoryId !== item.id) return;
    if (!result.ok) {
      setBookStatus(SHELF_ERRORS[result.error] || SHELF_ERRORS.other, false);
      return;
    }
  }

  setBookStatus('', false);
  shelfUi.player.src = loadedAudio.get(item.id);
  shelfUi.player.hidden = false;
}

function audioUrl(base64, type) {
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type }));
}

/** Runs however the book is closed, including with the Escape key. */
function closeBook() {
  openStoryId = null;
  shelfUi.player.pause();
  shelfUi.player.removeAttribute('src');
  shelfUi.player.load();
}

/* ---------- Events ---------- */

$('shelf-button').addEventListener('click', openShelf);
$('thanks-shelf-button').addEventListener('click', openShelf);
$('shelf-back').addEventListener('click', () => goToStart());
shelfUi.retry.addEventListener('click', loadShelf);

shelfUi.code.addEventListener('input', () => setFieldError(shelfUi.code, false));
shelfUi.codeForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const code = shelfUi.code.value.trim();
  if (!code) {
    setFieldError(shelfUi.code, true);
    shelfUi.code.focus();
    return;
  }
  saveFamilyCode(code);
  loadShelf();
});

shelfUi.player.addEventListener('loadedmetadata', () => {
  // Phones may refuse to start by themselves. The play button still works.
  fixDuration(shelfUi.player, () => {
    if (openStoryId) shelfUi.player.play().catch(() => {});
  });
});
shelfUi.player.addEventListener('error', () => {
  if (!shelfUi.player.hasAttribute('src')) return;
  shelfUi.player.hidden = true;
  setBookStatus("This device can't play this recording. Try another phone or a computer.", false);
});

$('open-book-close').addEventListener('click', () => shelfUi.book.close());
shelfUi.book.addEventListener('close', closeBook);
shelfUi.book.addEventListener('click', (event) => {
  // Only the area outside the page counts as the dialog itself.
  if (event.target === shelfUi.book) shelfUi.book.close();
});
