# Audiobooks without a connection

What the app does when the phone loses its connection, and the one-time setup that
downloads need.

## What works where

| Address | Survives dead zones | Downloads |
|---|---|---|
| `http://192.168.1.17:3000` or `http://jarvis…:3000` | yes | no |
| `https://jarvis.tail7e6adf.ts.net` | yes | yes |

Browsers only allow storage for offline use (service workers, `navigator.storage`) on
https addresses, so on the plain addresses the download button is hidden.

- **Dead zone while streaming:** what is already buffered keeps playing. When it runs out the
  player says "Waiting for connection…" and carries on from the same second once home answers.
  iOS suspends a web app in the background once its sound stops, so with the phone locked it
  only carries on when the app is opened again. A downloaded book doesn't have this problem.
- **Paused from the lock screen:** the play button there works for 30 minutes. After that iOS may
  suspend the app, and the book plays again once the app is opened.
- **Place:** kept on the device and sent when home answers. If another device has listened
  since, the newer place wins.
- **Downloaded book:** plays from the device, online or not.
- **Opening the app without a connection:** the Downloads page opens.

## Setup (once)

1. **Tailscale admin console → DNS → HTTPS Certificates → Enable.** The machine's name
   (`jarvis.tail7e6adf.ts.net`) then appears in the public certificate logs. The name only:
   nobody outside the tailnet can reach it.
2. **Access controls:** the rule that lets members reach the Pi on `tcp:3000` needs `tcp:443` too.
3. **On the Pi:**

   ```bash
   sudo tailscale serve --bg 3000
   ```

   It survives restarts. `tailscale serve status` shows it, and
   `sudo tailscale serve --https=443 off` removes it. This is `serve` (tailnet only), not
   `funnel` (public): never use `funnel`, the app has no login.
4. **On the phone:** open `https://jarvis.tail7e6adf.ts.net`, add it to the Home Screen and
   delete the old icon. Settings kept in the browser (profile preferences, playback speed) belong
   to the address, so they start fresh; places and favourites live on the NAS and carry over.

5. **Keep Tailscale on**, also at home: this address only works through it. The Tailscale app's
   **VPN On Demand** setting (Wi-Fi and cellular) reconnects it by itself. At home the phone
   normally talks to the Pi directly over the Wi-Fi.

## Using it

Tap the download button beside Play. A book takes about 27 MB an hour (a long one about
500 MB); keep the app open until it is done. An interrupted download continues where it was.
Books → Downloads lists what is on the device. iOS may clear a web app's storage when the
phone runs very low on space; the book then just has to be downloaded again.
