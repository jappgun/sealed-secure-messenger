# Sealed: private encrypted DMs (PBL project)

Four pages: welcome -> people list -> unlock -> chat. Messages are encrypted in the browser (PBKDF2 -> AES-256-GCM).
Each DM stays locked until both people enter the passcode they agreed on. A chat re-locks when you leave it,
switch tabs, press "Lock now", or are idle for 60 seconds. The server relays ciphertext only.

## Run locally
    npm install
    npm start        # http://localhost:3000 (open in two browsers/windows, different names)

## Deploy (GitHub + Render, free)
GitHub Pages only hosts static files and cannot run the Node/Socket.IO backend, so use GitHub for code and Render for hosting.
1. Create an empty GitHub repo, then in this folder:
       git init && git add . && git commit -m "Sealed"
       git branch -M main
       git remote add origin https://github.com/<you>/sealed.git
       git push -u origin main
2. render.com -> New + -> Web Service -> connect the repo.
3. Build `npm install`, Start `npm start`, Free plan -> Deploy.
4. Share the https URL. Both people enter their name, pick each other, and unlock with the agreed passcode.

## Limits
- Names are not passwords: anyone can sign in with a free name. Add accounts/auth for real use.
- Messages live in server memory for 24 hours and vanish on restart (free Render also sleeps when idle).
- Security depends on passcode strength; share it outside the app.
