# Bambu OTP Helper

Shows Bambu Lab login codes on a screen next to your printers, so a team sharing one
Bambu account doesn't have to chase down whoever can read the email.

![A 6-digit login code shown full screen with a countdown bar](docs/code.png)

1. Bambu emails a 6-digit login code to your shared Gmail inbox.
2. A small service on your Docker server spots the email and pulls out the code.
3. The code appears on a Raspberry Pi display with a countdown until it expires.

This is a community project. It is not affiliated with or endorsed by Bambu Lab.

> **Anyone who can see the screen can use the code.** Put the display somewhere only
> trusted people can see, and keep the service on your own network or behind HTTPS.

## What you need

- A Docker server with Docker Compose
- The Gmail account that receives your Bambu codes, with 2-Step Verification turned on
- A Raspberry Pi 3 or newer with at least 1 GB of RAM, running Raspberry Pi OS with desktop
- A screen for the Pi, plus a keyboard for first setup

Any device with a web browser also works as a display.

## 1. Set up the server

Create a Google app password at <https://myaccount.google.com/apppasswords>. It can read
the whole inbox, so a dedicated Gmail account is a good idea.

```sh
git clone https://github.com/frcerror404/BambuOTPHelper.git
cd BambuOTPHelper
cp .env.example .env
openssl rand -hex 32   # use this for AUTH_SECRET
```

Edit `.env` and fill in `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `UI_PASSWORD` and
`AUTH_SECRET`. If a value contains `$` or `#`, wrap it in single quotes. Then start it:

```sh
docker compose up -d --build
docker compose logs -f
```

You should see `Connected to IMAP and watching INBOX`. Open `http://YOUR-SERVER:3000`
and sign in with `UI_USERNAME` and `UI_PASSWORD`. It then waits for the next code.

| Sign in | Waiting for a code |
| --- | --- |
| ![Sign-in page](docs/sign-in.png) | ![Display showing Connected and six dashes](docs/waiting.png) |

To test it, sign in to Bambu with an email code, or send the inbox an email with the
subject `Bambu test` and `123456` in the body.

## 2. Set up the Raspberry Pi

On the Pi, download the kiosk script:

```sh
curl -fLo ~/kiosk.sh https://raw.githubusercontent.com/frcerror404/BambuOTPHelper/main/client/raspberry-pi/kiosk.sh
chmod +x ~/kiosk.sh
mkdir -p ~/.config/labwc
nano ~/.config/labwc/autostart
```

Add this line, with your server's address:

```sh
~/kiosk.sh http://YOUR-SERVER:3000 &
```

If you changed `WEB_PORT`, use that number instead of 3000. If the server is behind Traefik,
use `https://YOUR-DOMAIN` with no port.

Run `sudo raspi-config` to turn on desktop auto-login and turn off screen blanking, then
reboot. Sign in once with a keyboard. The Pi stays signed in for 90 days (`SESSION_DAYS`).

Press Alt+F4 to leave full screen.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | required | Inbox to watch |
| `UI_PASSWORD` | required | Password for the display page |
| `AUTH_SECRET` | required | Signs login sessions; at least 32 characters |
| `UI_USERNAME` | `admin` | Username for the display page |
| `WEB_PORT` | `3000` | Port on the Docker server |
| `SESSION_DAYS` | `90` | How long a display stays signed in |
| `OTP_EXPIRATION_MINUTES` | `5` | How long a code is shown |
| `IMAP_HOST`, `IMAP_PORT` | Gmail | Use another email provider |
| `IMAP_POLL_SECONDS` | `30` | Backup check in case a new-mail notification is missed |

Changing the username, password or `AUTH_SECRET` signs every display out.

## Optional: HTTPS with Traefik

If you already run Traefik, see the notes at the top of `docker-compose.traefik.yml`.

## Optional: Feather display

`client/Feather TFT ESP32-S2` has CircuitPython 10 code for the Adafruit ESP32-S2 TFT
Feather, a small Wi-Fi board with a built-in screen. It gets codes over MQTT.

1. In `.env`, uncomment the Feather settings and choose an MQTT password.
2. Create the broker login, using the same username and password:

   ```sh
   docker compose run --rm mqtt-broker mosquitto_passwd -c /mosquitto/config/passwordfile bambu
   ```

3. Run `docker compose up -d`.
4. Copy `code.py` and `lib` to the board's CIRCUITPY drive. Copy `settings.toml.example`
   there as `settings.toml` and fill it in.

Without Traefik, MQTT is not encrypted, so only use it on a network you trust.

## Troubleshooting

- **The service keeps restarting:** run `docker compose logs`. It lists missing settings.
- **IMAP login error:** use an app password, not your normal Google password.
- **No code appears:** check the email reached the inbox, not spam or another folder. Only
  emails with "Bambu" in the sender or subject are read.
- **Too many failed logins:** wait 15 minutes, or restart the service.

## Development

```sh
npm ci
npm test
npm run start:dev
```

`client/index.html` is a small Socket.IO test page for debugging.

## License

MIT. The Adafruit libraries have their own notices in
`client/Feather TFT ESP32-S2/THIRD_PARTY_LICENSES.txt`.
