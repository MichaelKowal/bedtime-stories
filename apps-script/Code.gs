/**
 * Receives story recordings from the website, saves them to a folder in your
 * Google Drive, and emails you each one. It also lists and plays them for the
 * site's bookshelf.
 *
 * Paste this into a new project at https://script.google.com, run `setup` once,
 * then deploy it as a web app. README.md has the full steps.
 *
 * Optional settings (Project Settings > Script Properties):
 *   FAMILY_CODE   The code people need to send stories and open the bookshelf.
 *                 The bookshelf stays closed until this is set.
 *   NOTIFY_EMAIL  Where to send notifications. Separate several with commas.
 *                 Defaults to the Google account that owns this script.
 */

const FOLDER_NAME = 'Story recordings';
const MAX_FILE_BYTES = 20 * 1024 * 1024; // Keep in step with app.js.
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024; // Bigger files are linked, not attached.
const MAX_UPLOADS_PER_DAY = 40; // Stops a stranger filling your Drive.

const MIME_BY_EXTENSION = {
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  mp3: 'audio/mpeg',
  aac: 'audio/aac',
  wav: 'audio/wav',
  webm: 'audio/webm',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
  caf: 'audio/x-caf',
  amr: 'audio/amr',
  '3gp': 'audio/3gpp',
};

/** Run this once by hand. It grants permissions and sends a test email. */
function setup() {
  const folder = getFolder_();
  MailApp.sendEmail({
    to: notifyAddress_(),
    subject: 'Story recordings are set up',
    body: 'New recordings will be saved here:\n' + folder.getUrl(),
  });
  console.log('Recordings folder: ' + folder.getUrl());
}

/** Lets you open the web app URL in a browser to check that it is live. */
function doGet() {
  return ContentService.createTextOutput('Ready to receive stories.');
}

function doPost(e) {
  try {
    const request = JSON.parse(e.postData.contents);
    if (request.action === 'list') return json_(listStories_(request));
    if (request.action === 'audio') return json_(readStory_(request));
    return json_(receiveStory_(request));
  } catch (error) {
    console.error(error);
    return json_({ ok: false, error: 'server' });
  }
}

function receiveStory_(request) {
  const properties = PropertiesService.getScriptProperties();
  if (familyCode_() && !codeMatches_(request)) {
    return { ok: false, error: 'code' };
  }

  const book = cleanText_(request.book, 120);
  const author = cleanText_(request.author, 120); // Optional.
  const reader = cleanText_(request.reader, 80);
  if (!book || !reader || !request.audio) {
    return { ok: false, error: 'missing' };
  }

  const extension = String(request.extension || '').toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(MIME_BY_EXTENSION, extension)) {
    return { ok: false, error: 'type' };
  }

  // Base64 is a third larger than the file, so this checks before decoding.
  const audio = String(request.audio);
  if (audio.length * 0.75 > MAX_FILE_BYTES + 3) {
    return { ok: false, error: 'size' };
  }

  // If the reply to an earlier attempt got lost, don't save the story twice.
  const cache = CacheService.getScriptCache();
  const uploadKey = 'upload:' + cleanText_(request.id, 60);
  if (cache.get(uploadKey)) {
    return { ok: true };
  }

  if (!claimUploadSlot_(properties)) {
    return { ok: false, error: 'limit' };
  }

  const date = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const fileName =
    [fileNamePart_(book), fileNamePart_(reader), date].join(' - ') + '.' + extension;
  const bytes = Utilities.base64Decode(audio);
  const blob = Utilities.newBlob(bytes, MIME_BY_EXTENSION[extension], fileName);

  const file = getFolder_().createFile(blob);
  file.setDescription(describeStory_(book, author, reader));
  cache.put(uploadKey, 'saved', 21600);

  // The story is already safe in Drive, so a failed email isn't a failed upload.
  try {
    notify_(book, author, reader, file, bytes.length <= MAX_ATTACHMENT_BYTES ? blob : null);
  } catch (error) {
    console.error('Saved ' + fileName + ' but could not send the email: ' + error);
  }

  return { ok: true };
}

/** Lists the recordings for the bookshelf, newest first. */
function listStories_(request) {
  const refusal = refuseReading_(request);
  if (refusal) return refusal;

  const stories = [];
  const files = getFolder_().getFiles();
  while (files.hasNext()) {
    const file = files.next();
    if (file.isTrashed()) continue;
    const name = file.getName();
    if (!audioType_(name, file.getMimeType())) continue;
    const details = storyDetails_(name, file.getDescription() || '');
    stories.push({
      id: file.getId(),
      book: details.book,
      author: details.author,
      reader: details.reader,
      date: file.getDateCreated().toISOString(),
    });
  }
  stories.sort((a, b) => b.date.localeCompare(a.date));
  return { ok: true, stories: stories };
}

/** Sends back the audio for one recording. */
function readStory_(request) {
  const refusal = refuseReading_(request);
  if (refusal) return refusal;

  // This script can open anything in your Drive, so only ever share files that
  // are directly inside the recordings folder.
  let file;
  try {
    file = DriveApp.getFileById(String(request.id || ''));
  } catch (error) {
    return { ok: false, error: 'gone' };
  }
  const type = audioType_(file.getName(), file.getMimeType());
  if (!type || file.isTrashed() || !isInFolder_(file, getFolder_().getId())) {
    return { ok: false, error: 'gone' };
  }
  if (file.getSize() > MAX_FILE_BYTES) {
    return { ok: false, error: 'size' };
  }
  return { ok: true, type: type, audio: Utilities.base64Encode(file.getBlob().getBytes()) };
}

function isInFolder_(file, folderId) {
  const parents = file.getParents();
  while (parents.hasNext()) {
    if (parents.next().getId() === folderId) return true;
  }
  return false;
}

/** Unlike sending a story, reading them always needs a family code. */
function refuseReading_(request) {
  if (!familyCode_()) return { ok: false, error: 'locked' };
  if (!codeMatches_(request)) return { ok: false, error: 'code' };
  return null;
}

function familyCode_() {
  const code = PropertiesService.getScriptProperties().getProperty('FAMILY_CODE');
  return (code || '').trim().toLowerCase();
}

function codeMatches_(request) {
  return String(request.code || '').trim().toLowerCase() === familyCode_();
}

/** Returns the audio type for a file, or an empty string if it isn't audio. */
function audioType_(name, driveType) {
  const extension = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  if (Object.prototype.hasOwnProperty.call(MIME_BY_EXTENSION, extension)) {
    return MIME_BY_EXTENSION[extension];
  }
  return String(driveType).indexOf('audio/') === 0 ? driveType : '';
}

/** storyDetails_ reads this text back, so change the two together. */
function describeStory_(book, author, reader) {
  return '"' + book + '"' + (author ? ' by ' + author + ',' : '') + ' read by ' + reader;
}

/**
 * Works out the book, author and reader. The description has the exact text
 * people typed. If you rename the file in Drive, the book and reader come from
 * the new file name instead. The author is only ever in the description.
 */
function storyDetails_(fileName, description) {
  const described = description.match(/^"(.+)"(?: by (.+),)? read by (.+)$/);
  const author = (described && described[2]) || '';
  if (described) {
    const original = fileNamePart_(described[1]) + ' - ' + fileNamePart_(described[3]) + ' - ';
    if (fileName.indexOf(original) === 0) {
      return { book: described[1], author: author, reader: described[3] };
    }
  }
  const baseName = fileName.replace(/\.[a-z0-9]{2,4}$/i, '');
  const parts = baseName.match(/^(.+) - (.+?) - \d{4}-\d{2}-\d{2}$/);
  return parts
    ? { book: parts[1], author: author, reader: parts[2] }
    : { book: baseName, author: author, reader: '' };
}

function notify_(book, author, reader, file, attachment) {
  const url = file.getUrl();
  const folderUrl = getFolder_().getUrl();
  const attachmentNote = attachment
    ? 'The recording is attached and saved in your Drive.'
    : 'The recording is too big to attach, but it is saved in your Drive.';

  const message = {
    to: notifyAddress_(),
    subject: reader + ' read "' + book + '"',
    name: 'Story recordings',
    body: [
      reader + ' recorded "' + book + '"' + (author ? ' by ' + author : '') + '.',
      attachmentNote,
      '',
      'Listen: ' + url,
      'All recordings: ' + folderUrl,
    ].join('\n'),
    htmlBody:
      '<p><strong>' + escapeHtml_(reader) + '</strong> recorded <strong>' +
      escapeHtml_(book) + '</strong>' + (author ? ' by ' + escapeHtml_(author) : '') + '.</p>' +
      '<p>' + attachmentNote + '</p>' +
      '<p><a href="' + url + '">Listen in Drive</a><br>' +
      '<a href="' + folderUrl + '">See all recordings</a></p>',
  };
  if (attachment) {
    message.attachments = [attachment];
  }
  MailApp.sendEmail(message);
}

function notifyAddress_() {
  const override = PropertiesService.getScriptProperties().getProperty('NOTIFY_EMAIL');
  return (override || '').trim() || Session.getEffectiveUser().getEmail();
}

/** Finds the recordings folder, even if you have renamed or moved it. */
function getFolder_() {
  const properties = PropertiesService.getScriptProperties();
  const savedId = properties.getProperty('FOLDER_ID');
  if (savedId) {
    try {
      const saved = DriveApp.getFolderById(savedId);
      if (!saved.isTrashed()) {
        return saved;
      }
    } catch (error) {
      console.warn('The saved folder is gone, so a new one will be made: ' + error);
    }
  }
  const folder = DriveApp.createFolder(FOLDER_NAME);
  properties.setProperty('FOLDER_ID', folder.getId());
  return folder;
}

/** Counts today's uploads. Returns false once the daily limit is reached. */
function claimUploadSlot_(properties) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    const saved = JSON.parse(properties.getProperty('DAILY_COUNT') || '{}');
    const count = saved.day === today ? saved.count : 0;
    if (count >= MAX_UPLOADS_PER_DAY) {
      return false;
    }
    properties.setProperty('DAILY_COUNT', JSON.stringify({ day: today, count: count + 1 }));
    return true;
  } finally {
    lock.releaseLock();
  }
}

function cleanText_(value, maxLength) {
  return String(value || '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function fileNamePart_(text) {
  return text.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled';
}

function escapeHtml_(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function json_(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
