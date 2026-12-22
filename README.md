# Read us a story

A small site where friends and family record themselves reading children's books. Each recording is saved to your Google Drive, emailed to you, and added to a bookshelf that family can listen to.

- **The site** (`index.html`, `styles.css`, `app.js`, `shelf.js`, `config.js`) runs on GitHub Pages.
- **The upload script** (`apps-script/Code.gs`) runs free in your Google account. It saves the audio, sends the email and supplies the bookshelf.

## 1. Set up the upload script

1. Go to [script.google.com](https://script.google.com) and create a new project.
2. Replace the sample code with everything in `apps-script/Code.gs`, then save.
3. Choose `setup` in the function menu and click **Run**.
4. Approve the permissions. Google warns that it hasn't verified the app, because it's your own private script. Choose **Advanced**, then the link to continue to your project.
5. Check your inbox for a test email with a link to the new **Story recordings** folder.
6. Click **Deploy > New deployment** and choose the **Web app** type. Set:
   - **Execute as:** Me
   - **Who has access:** Anyone (not "Anyone with Google account")
7. Copy the web app URL. It ends in `/exec`. Opening it in a browser should show "Ready to receive stories."

If "Anyone" isn't offered, your Google Workspace settings are blocking it. A personal Gmail account works.

## 2. Add a family code

Your site and upload URL are public. The code stops strangers from sending you files or hearing your family's stories. The bookshelf stays closed until you set one.

1. In Apps Script, open **Project Settings > Script Properties**.
2. Add a property called `FAMILY_CODE` with a value that's hard to guess, such as three unrelated words: `otter-lantern-pickle`. Don't use that example or a family name.
3. Share the site with the code on the end of the link: `https://YOUR-NAME.github.io/YOUR-REPO/#code=YOUR-CODE`

People who use that link never have to type the code. Anyone without it is asked for it when they send a story or open the bookshelf. Anyone who has the link can hear every story, so share it only with people you trust. To shut out an old link, change the code and share the new one. Don't put the code in this repository.

To send notifications somewhere else, or to more than one person, add a `NOTIFY_EMAIL` property. Separate addresses with commas.

## 3. Connect and publish the site

1. Paste your web app URL into `config.js`.
2. Put these files in a GitHub repository. It has to be public on GitHub's free plan.
3. In the repository, open **Settings > Pages**, choose **Deploy from a branch**, then pick `main` and `/ (root)`.
4. Open the site on your phone and send yourself a short test story.

## The bookshelf

The shelf shows every audio file in your **Story recordings** folder, newest first. The files stay private in your Drive, and the script sends the audio only to people with the family code.

- **Remove a story:** delete its file from the folder, or move it out.
- **Fix a title or name:** rename the file in Drive, keeping the `Book - Reader - 2026-12-22.m4a` pattern.
- **Add an older recording:** put the audio file in the folder and name it the same way.

Until `config.js` has your web app URL, the shelf shows sample books.

## Try it on your computer first

In a terminal, `cd` into the folder that contains `index.html`, then run:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Then open <http://localhost:8000>. Browsers only allow microphone access on `localhost` or an `https` address, so opening `index.html` directly may not work.

## Limits

| What | Limit |
| --- | --- |
| Recording length | 20 minutes |
| File size | 20 MB |
| Email attachment | 15 MB. Bigger files are linked instead. |
| Uploads per day | 40 |
| Storage | Whatever is free in your Google Drive |

The file size limit is set in both `app.js` and `Code.gs`, so change both together.

## Changing the script later

Saving the script doesn't update the live version. Go to **Deploy > Manage deployments**, click the pencil, choose **New version** and deploy. The URL stays the same. Creating a new deployment instead gives you a new URL.

## If something goes wrong

- **Stories don't send:** check that access is set to "Anyone" and that the URL in `config.js` ends in `/exec`. Errors appear in Apps Script under **Executions**.
- **A story won't load on the shelf:** long recordings take longer to arrive, so give it a minute. Files over 20 MB only play in Drive.
- **The microphone doesn't work:** links opened inside chat apps often can't use it. Open the site in Safari or Chrome.
- **No email:** check spam, then the Drive folder. Recordings are saved even if the email fails.
- **A recording won't play:** some browsers record in WebM format, which older Apple software can't open. Play it in Drive or with VLC.
