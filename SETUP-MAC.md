# DorkPilot on a Mac

DorkPilot finds recent student jobs in Germany, writes a CV and a cover letter for each one, and fills in the application form in your Chrome. You accept every job and solve the CAPTCHAs.

Your details, CVs and job list are stored on your Mac. They leave it only when you apply to a company or, if you install Claude Code, when Claude answers a form question.

## 1. What you need

- **Google Chrome**
- **Python 3.10 or newer**: https://www.python.org/downloads/macos/. After installing, open **Applications > Python 3.x** and double-click **Install Certificates.command**.
- Optional: **Claude Code**, logged in with your own account. It answers form questions DorkPilot does not know, using only your saved facts, and counts toward your own Claude usage. Without it, those questions are left to you.

## 2. Download and install

Open **Terminal** and run:

```
cd ~
git clone https://github.com/pateldevxd/jobpilote.git
sh ~/jobpilote/server/install-mac.sh
```

If your Mac asks to install the command line developer tools, accept, wait until it is done and run the lines again.

At the end it says **Installed**. The server now runs in the background and looks for new jobs at 7:00 and 19:00.

## 3. Add DorkPilot to Chrome

1. Open `chrome://extensions` and switch on **Developer mode** (top right).
2. Click **Load unpacked** and choose the folder `jobpilote` in your home folder.
3. Click the DorkPilot icon. It connects to the server by itself.

## 4. Your own details

**CV facts.** Every CV and letter is written from one file, `~/jobpilot-data/profile.json`. Copy the example, then replace **everything** in it with your own facts:

```
cp -n ~/jobpilote/examples/profile.example.json ~/jobpilot-data/profile.json
open -e ~/jobpilot-data/profile.json
```

- The easiest way: give the example file and your CV to an AI assistant and ask it to fill in the same structure, using only facts from your CV.
- `known` lists the tools you really know, each with the search pattern that finds it in a job ad.
- `focus` holds one version of your CV per field, such as data or software. `match` decides which version fits a job.
- Check the file with `python3 -m json.tool ~/jobpilot-data/profile.json`. If something is wrong, it names the line.

**Form answers.** In DorkPilot open **New jobs**, fill in **My information** (address, work permit, languages, earliest start and so on) and save.

Leave **Apply by itself** and **press send for me** on **no** until you have checked your first few applications.

**Optional documents**, attached when a form asks for them:

- `~/jobpilot-data/enrolment.pdf`: certificate of enrolment
- `~/jobpilot-data/transcript.pdf`: transcript of records

## 5. Use it

All of this is on the **New jobs** page:

1. **Run now** looks for jobs. The first time takes several minutes.
2. **Write CV** on a job you like. The CV and letter are ready after a short while.
3. Read both PDFs, then click **Approve**.
4. **Open and fill** opens the form and fills it in. Chrome asks once for access to the form sites. Check the form, solve the CAPTCHA and send it.

## Update

```
cd ~/jobpilote && git pull && sh server/install-mac.sh
```

Then click ↻ on DorkPilot in `chrome://extensions` and reload the DorkPilot tab.

## If something does not work

- **DorkPilot is not connected**: run the installer again, then click ↻ on DorkPilot.
- **The server does not start**: look into `~/jobpilot-data/api.log`.
- **No CVs are written**: `profile.json` is missing or has a mistake (step 4).
- **Remove the server**: `sh ~/jobpilote/server/install-mac.sh remove`. Your data stays in `~/jobpilot-data`.
