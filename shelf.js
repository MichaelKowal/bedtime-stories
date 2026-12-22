"use strict";

// The bookshelf. Uses the helpers and family code from app.js.

const COVERS = [
  { cover: "var(--red)", text: "var(--paper)" },
  { cover: "var(--yellow)", text: "var(--ink)" },
  { cover: "var(--blue)", text: "var(--paper)" },
  { cover: "var(--green)", text: "var(--ink)" },
  { cover: "var(--coral)", text: "var(--ink)" },
  { cover: "var(--ink)", text: "var(--paper)" },
];

// Title lettering. index.html loads these from Google Fonts. The scale evens out
// fonts that look smaller than others at the same size.
const TITLE_FONTS = [
  { family: "Andika, sans-serif", weight: 700, scale: 1 },
  { family: '"Bree Serif", serif', weight: 400, scale: 1.06 },
  { family: '"Lilita One", sans-serif', weight: 400, scale: 1.06 },
  { family: '"Patrick Hand", cursive', weight: 400, scale: 1.18 },
  { family: '"Josefin Sans", sans-serif', weight: 700, scale: 1 },
  { family: '"Abril Fatface", serif', weight: 400, scale: 1 },
];

// Shown only until config.js has an upload URL, so you can see how it looks.
const SAMPLE_STORIES = [
  ["Goodnight Moon", "Margaret Wise Brown", "Grandma"],
  ["The Very Hungry Caterpillar", "Eric Carle", "Uncle Joe"],
  ["Corduroy", "Don Freeman", "Aunt Maya"],
  ["Where the Wild Things Are", "Maurice Sendak", "Grandpa"],
  ["Blueberries for Sal", "Robert McCloskey", "Sam"],
  ["If You Give a Mouse a Cookie", "Laura Numeroff", "Priya"],
  ["Madeline", "Ludwig Bemelmans", "Grandma"],
  ["The Snowy Day", "Ezra Jack Keats", "Uncle Joe"],
].map(([book, author, reader], index) => ({
  id: `sample-${index}`,
  book,
  author,
  reader,
  date: "",
}));

const LETTER_WIDTH = 0.6; // A letter's rough width, as a share of the font size.

// Space the outline and the gaps around the label take up, in pixels.
const SPINE_MARGIN = { ends: 36, sides: 16 };

const SHELF_ERRORS = {
  // The first version of Code.gs treats a request for the shelf as an unfinished upload.
  missing:
    "The Google script is out of date. Paste in the latest Code.gs and deploy a new version.",
  server:
    "The Google script ran into a problem. The details are under Executions in Apps Script.",
  locked:
    "The bookshelf isn't open yet. It needs a family code in the Google script's settings first.",
  gone: "This story is no longer on the shelf.",
  size: "This recording is too big to play here.",
  other:
    "The story didn't load. Check your connection, then close the book and try again.",
};

const shelfUi = {
  status: $("shelf-status"),
  codeForm: $("shelf-code-form"),
  code: $("shelf-code"),
  retry: $("shelf-retry"),
  list: $("shelf"),
  book: $("open-book"),
  bookTitle: $("open-book-title"),
  bookAuthor: $("open-book-author"),
  bookReader: $("open-book-reader"),
  bookStatus: $("open-book-status"),
  bookProgress: $("open-book-progress"),
  player: $("open-book-player"),
  controls: createPlayer($("open-book-player")), // In player.js.
};

const loadedAudio = new Map(); // Story id to audio URL, so replays are instant.
let openStoryId = null;
let latestLoad = 0;
let shelfStories = []; // What's on the shelf now.

/* ---------- The shelf ---------- */

/** Fills the shelf. Books already showing stay put while it checks for new ones. */
async function loadShelf(fromCodeForm = false) {
  latestLoad += 1;
  const thisLoad = latestLoad;
  shelfUi.codeForm.hidden = true;
  shelfUi.retry.hidden = true;

  if (!uploadUrl) {
    shelfUi.status.textContent =
      "These are sample books. Real stories appear once the site is connected.";
    showBooks(SAMPLE_STORIES);
    return;
  }
  if (!familyCode) {
    askForCode(false);
    return;
  }

  const hasBooks = shelfUi.list.children.length > 0;
  if (!hasBooks) shelfUi.status.textContent = "Getting the books…";
  shelfUi.list.hidden = false; // An empty shelf holds the space while it loads.

  let result;
  try {
    result = await callScript({ action: "list", code: familyCode });
  } catch (error) {
    console.error("Could not load the bookshelf:", error);
    result = { ok: false, error: "other" };
  }
  if (thisLoad !== latestLoad) return; // A newer request has taken over.

  if (result.ok && Array.isArray(result.stories)) {
    shelfUi.status.textContent = result.stories.length
      ? "Tap on a book to play it."
      : "No stories yet. Yours could be the first.";
    showBooks(result.stories);
  } else if (result.error === "code") {
    askForCode(true, fromCodeForm);
  } else if (result.error === "locked") {
    shelfUi.status.textContent = SHELF_ERRORS.locked;
    shelfUi.list.hidden = true;
  } else {
    shelfUi.status.textContent = ["missing", "server"].includes(result.error)
      ? SHELF_ERRORS[result.error]
      : "The bookshelf didn't load. Check your connection and try again.";
    shelfUi.retry.hidden = false;
    shelfUi.list.hidden = !hasBooks;
  }
}

function askForCode(wasWrong, moveFocus = false) {
  shelfUi.status.textContent =
    "Enter the family code to see which books have already been read.";
  shelfUi.code.value = wasWrong ? familyCode : "";
  setFieldError(shelfUi.code, wasWrong);
  shelfUi.codeForm.hidden = false;
  shelfUi.list.hidden = true;
  shelfUi.list.replaceChildren();
  shelfStories = [];
  if (moveFocus) shelfUi.code.focus();
}

/** Turns an id into a number, so a book looks the same on every visit. */
function numberFrom(text) {
  let number = 7;
  for (const character of text)
    number = (number * 31 + character.charCodeAt(0)) >>> 0;
  // Mix the digits so similar ids don't make similar books.
  number = Math.imul(number ^ (number >>> 15), 2654435761) >>> 0;
  return (number ^ (number >>> 13)) >>> 0;
}

/** Reduces a title to its plain words, so "The Snowy Day!" matches "snowy day". */
function plainTitle(title) {
  return title
    .normalize("NFD")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^(the|a|an) /, "");
}

function storiesTitled(title) {
  const wanted = plainTitle(title);
  return wanted
    ? shelfStories.filter((item) => plainTitle(item.book) === wanted)
    : [];
}

/** Picks from a list by number, avoiding whatever the book next to it has. */
function pickDifferent(list, number, neighbor) {
  const index = number % list.length;
  return list[index] === neighbor
    ? list[(index + 1) % list.length]
    : list[index];
}

function showBooks(stories) {
  shelfStories = stories;
  updateBookNote(); // The list can arrive after someone starts typing a title.
  let cover = null;
  let font = null;
  const books = stories.map((item) => {
    const number = numberFrom(item.id);
    cover = pickDifferent(COVERS, number, cover);
    font = pickDifferent(TITLE_FONTS, Math.floor(number / 512), font);
    return makeBook(item, cover, font, number);
  });
  shelfUi.list.replaceChildren(...books);
  shelfUi.list.hidden = false;
}

/**
 * Picks a title size in pixels. Short titles tend to be bigger, but each book
 * also varies by its own number, so two copies of one title can differ.
 */
function titleSize(title, lineLength, number) {
  const usual = Math.max(17, 24 - title.length * 0.25);
  const variation = ((Math.floor(number / 4096) % 9) - 4) * 0.9; // -3.6 to 3.6
  const longestWord = Math.max(
    ...title.split(/\s+/).map((word) => word.length),
  );
  const biggestThatFits = lineLength / (longestWord * LETTER_WIDTH);
  return Math.max(12, Math.min(usual + variation, biggestThatFits));
}

/** Estimates how many lines a title wraps onto. */
function countLines(title, lettersPerLine) {
  let lines = 1;
  let used = 0;
  for (const word of title.split(/\s+/)) {
    if (used > 0 && used + 1 + word.length > lettersPerLine) {
      lines += 1;
      used = word.length;
    } else {
      used += (used > 0 ? 1 : 0) + word.length;
    }
    // A very long word breaks across lines.
    lines += Math.floor((word.length - 1) / lettersPerLine);
  }
  return lines;
}

function makeBook(item, colors, font, number) {
  const title =
    item.book.length > 46 ? `${item.book.slice(0, 45).trim()}…` : item.book;

  const names = [item.author, item.reader && `Read by ${item.reader}`].filter(
    Boolean,
  );

  // Books vary from 220 to 324px tall. Long titles and names need taller ones.
  const variedHeight =
    (title.length > 26 ? 300 : 220) +
    (number % (title.length > 26 ? 4 : 8)) * 8;
  const longestName = Math.max(0, ...names.map((name) => name.length));
  const heightForNames = Math.min(250, Math.ceil(100 + longestName * 7.5));
  const height = Math.max(variedHeight, heightForNames);
  const lineLength = height - SPINE_MARGIN.ends;
  const size = titleSize(title, lineLength, number);
  const fontSize = size * font.scale;
  const lineHeight = Math.round(fontSize * 1.2);
  const lines = countLines(
    title,
    Math.floor(lineLength / (size * LETTER_WIDTH) + 0.01),
  );
  const extraWidth = (Math.floor(number / 64) % 7) * 2;

  const button = document.createElement("button");
  button.type = "button";
  button.className = "spine";
  button.setAttribute(
    "aria-label",
    item.book +
      (item.author ? ` by ${item.author}` : "") +
      (item.reader ? `, read by ${item.reader}` : ""),
  );
  button.style.setProperty("--cover", colors.cover);
  button.style.setProperty("--cover-text", colors.text);
  button.style.setProperty(
    "--title-font",
    `${font.weight} ${fontSize.toFixed(1)}px/${lineHeight}px ${font.family}`,
  );
  button.style.setProperty(
    "--spine-width",
    `${SPINE_MARGIN.sides + lines * lineHeight + names.length * 20 + extraWidth}px`,
  );
  button.style.setProperty("--spine-height", `${height}px`);

  const text = document.createElement("span");
  text.className = "spine-text";
  const titleText = document.createElement("span");
  titleText.className = "spine-title";
  titleText.textContent = title;
  text.append(titleText);
  for (const name of names) {
    const nameText = document.createElement("span");
    nameText.className = "spine-name";
    nameText.textContent = name;
    text.append(nameText);
  }
  button.append(text);
  button.addEventListener("click", () => openBook(item, colors));

  const listItem = document.createElement("li");
  listItem.append(button);
  return listItem;
}

/* ---------- One open book ---------- */

function formatDate(date) {
  const parsed = new Date(date);
  if (!date || Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function setBookStatus(text, loading) {
  shelfUi.bookStatus.textContent = text;
  shelfUi.bookStatus.hidden = !text;
  shelfUi.bookProgress.hidden = !loading;
}

async function openBook(item, colors) {
  openStoryId = item.id;
  shelfUi.book.style.setProperty("--cover", colors.cover);
  shelfUi.book.style.setProperty("--cover-text", colors.text);
  shelfUi.bookTitle.textContent = item.book;
  setMessage(shelfUi.bookAuthor, item.author && `By ${item.author}`);
  shelfUi.bookReader.textContent = [
    item.reader && `Read by ${item.reader}`,
    formatDate(item.date),
  ]
    .filter(Boolean)
    .join(", ");
  shelfUi.controls.hidden = true;
  shelfUi.book.showModal();

  if (!uploadUrl) {
    setBookStatus(
      "This is a sample book, so there's nothing to play yet.",
      false,
    );
    return;
  }

  if (!loadedAudio.has(item.id)) {
    setBookStatus(
      "Getting the story. Longer files can take a little while.",
      true,
    );
    let result;
    try {
      result = await callScript({
        action: "audio",
        code: familyCode,
        id: item.id,
      });
      if (result.ok)
        loadedAudio.set(item.id, audioUrl(result.audio, result.type));
    } catch (error) {
      console.error("Could not load the story:", error);
      result = { ok: false, error: "other" };
    }
    // The book may have been closed, or another opened, while this loaded.
    if (openStoryId !== item.id) return;
    if (!result.ok) {
      setBookStatus(SHELF_ERRORS[result.error] || SHELF_ERRORS.other, false);
      return;
    }
  }

  setBookStatus("", false);
  shelfUi.player.src = loadedAudio.get(item.id);
  shelfUi.controls.hidden = false;
}

function audioUrl(base64, type) {
  const bytes = Uint8Array.from(atob(base64), (character) =>
    character.charCodeAt(0),
  );
  return URL.createObjectURL(new Blob([bytes], { type }));
}

/** Runs however the book is closed, including with the Escape key. */
function closeBook() {
  openStoryId = null;
  shelfUi.player.pause();
  shelfUi.player.removeAttribute("src");
  shelfUi.player.load();
}

/* ---------- Events ---------- */

$("thanks-shelf-button").addEventListener("click", () => {
  goToStart();
  $("shelf-title").focus({ preventScroll: true });
  $("shelf-title").scrollIntoView({ block: "start" });
});
shelfUi.retry.addEventListener("click", () => loadShelf());

shelfUi.code.addEventListener("input", () =>
  setFieldError(shelfUi.code, false),
);
shelfUi.codeForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const code = shelfUi.code.value.trim();
  if (!code) {
    setFieldError(shelfUi.code, true);
    shelfUi.code.focus();
    return;
  }
  saveFamilyCode(code);
  loadShelf(true);
});

shelfUi.player.addEventListener("loadedmetadata", () => {
  // Phones may refuse to start by themselves. The play button still works.
  fixDuration(shelfUi.player, () => {
    if (openStoryId) shelfUi.player.play().catch(() => {});
  });
});
shelfUi.player.addEventListener("error", () => {
  if (!shelfUi.player.hasAttribute("src")) return;
  shelfUi.controls.hidden = true;
  setBookStatus(
    "This device can't play this recording. Try another phone or a computer.",
    false,
  );
});

$("open-book-close").addEventListener("click", () => shelfUi.book.close());
shelfUi.book.addEventListener("close", closeBook);
shelfUi.book.addEventListener("click", (event) => {
  // Only the area outside the page counts as the dialog itself.
  if (event.target === shelfUi.book) shelfUi.book.close();
});

loadShelf();
