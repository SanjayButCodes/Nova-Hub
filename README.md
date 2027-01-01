# Nova Hub

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
![Node 22+](https://img.shields.io/badge/node-%E2%89%A522-339933)
![TypeScript](https://img.shields.io/badge/TypeScript-React%20%2B%20Express-3178C6)
![ESP32](https://img.shields.io/badge/firmware-ESP32%20Arduino-E7352C)

**A personal day dashboard with its own ESP32 desk display.** Nova Hub is a web app and a small server that pull in your Google Calendar and Tasks, your habits and the weather, write a short AI briefing with Gemini, and show it all on the **Nova**: a 16x2 LCD gadget you can build for a few dollars. The firmware, the server and the web app live in this one repository.

## Screenshots

![Today dashboard](docs/screenshots/dashboard.png)
*The Today dashboard: next event, alarms, tasks, habits, focus timer and the daily briefing (demo mode).*

![Nova tab with the live LCD preview](docs/screenshots/nova-device.png)
*The Nova tab: a live mirror of the 16x2 LCD, plus sending text to the device.*

<img src="docs/screenshots/mobile.png" alt="Mobile layout" width="260">

*The same dashboard on a phone.*

## What it does

- **Today dashboard:** calendar events, Google Tasks (add, tick off, delete), habits, weather, alarms and a focus timer, in the browser on a PC or phone (installable as a PWA).
- **Daily AI briefing:** Gemini writes a short summary of your day. You can steer it with your own preferences, and it falls back to a local summary when Gemini is busy or unreachable.
- **The Nova desk display:** an ESP32 with an LCD, three buttons and a speaker. It shows your day with animations, rings alarms by itself (even without Wi-Fi) and runs a Pomodoro timer.
- **Live LCD preview:** the web app draws the same screens and animations the firmware does, so you see what the Nova shows.
- **Send text to the LCD:** type a message in the web app and it appears on the Nova.
- **Easy setup:** the Nova starts its own Wi-Fi hotspot (with or without a password) and a setup page on your phone. It can stay on your home Wi-Fi and keep the hotspot on at the same time.
- **Over-the-air updates:** upload new firmware to your own server and the Nova installs it over Wi-Fi.
- **Runs anywhere:** on your own computer, or 24/7 on a small server with Docker and automatic HTTPS (Caddy and Let's Encrypt).

## How it fits together

```mermaid
flowchart LR
  B["Browser<br/>(PC or phone)"] <--> S["Nova Hub server<br/>(Node + Express)"]
  N["ESP32 Nova<br/>(asks every 5 s)"] <--> S
  S --> G["Google Calendar + Tasks"]
  S --> W["Weather"]
  S -.-> A["Gemini daily briefing<br/>(optional)"]
```

The server keeps your Google login and hands the same information to the Nova, so its screen stays up to date. The Nova only talks to your server, never to Google directly.

## Quick start

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/SanjayButCodes/Nova-Hub.git
cd Nova-Hub
npm install
cp .env.example .env
DEMO_MODE=true npm run dev
```

Open http://localhost:3000 and press **Open the demo** to look around with sample data and no Google account. Sections 1 to 4 below connect your real Google account, and section 5 builds the Nova.

## Contents

| I want to... | Go to |
| --- | --- |
| Install and try the demo | [1. Install](#1-install) |
| Connect Google Calendar and Tasks | [2. Connect your Google account](#2-connect-your-google-account) |
| Build the ESP32 desk display | [5. Build the Nova (ESP32)](#5-build-the-nova-esp32) |
| Use it as an Android app | [Android app](#android-app) |
| Run it 24/7 on a server with HTTPS | [Moving to a real host](#moving-to-a-real-host) |
| See every setting | [Settings (`.env`)](#settings-env) |
| Understand what is stored and how it is protected | [Your data and safety](#your-data-and-safety) |
| Write your own client for the Nova's protocol | [How the ESP32 talks to the server](#how-the-esp32-talks-to-the-server) |
| Fix a problem | [Troubleshooting](#troubleshooting) |

## Tech stack

- **Web app:** React 19, Vite, Tailwind CSS 4, TypeScript
- **Server:** Node 22, Express 5, TypeScript (run with `tsx`), Google OAuth, Gemini REST API
- **Firmware:** Arduino C++ for the ESP32 (Arduino core 3.x, ArduinoJson), with its pure logic tested on a computer
- **Deployment:** Docker, Docker Compose, Caddy

## Tests

```bash
npm run lint   # type check
npm test       # web app and server tests (node:test)
```

The firmware logic (display, alarms, protocol, animations, OTA) has host tests that run on a computer without the board: `firmware/nova/test/run_tests.sh`. See section 5L.

## 1. Install

You need Node.js 22 or newer (`node -v` shows your version, download from https://nodejs.org).

```bash
cd Nova-Hub
npm install
cp .env.example .env
```

To look around without a Google account:

```bash
DEMO_MODE=true npm run dev
```

Open http://localhost:3000 and press **Open the demo**. Stop the server with Ctrl+C.

## 2. Connect your Google account

Nova Hub reads your calendar events (read only) and your Google Tasks (it can add, tick off and delete tasks). Google wants every app that does this to be registered first. It is free, takes about 10 minutes and you only do it once. Use your personal Google account; the administrator of a school or work account can restrict this.

### A. Create the Google keys (Personal mode)

Personal mode is made for an app that only you use: Google does not review it, shows no "unverified app" warning and the login does not expire after 7 days.

1. Open https://console.cloud.google.com/auth/overview/personal and sign in with the Google account whose calendar you want to use.
2. Keep the suggested project and choose **Web application** as the application type.
3. Under **Authorized redirect URIs** add exactly `http://localhost:3000/auth/google/callback`
4. Tick the Terms of Service box and press **Continue**.
5. Copy the **Client ID** and the **Client secret** from the dialog. Google shows the secret only once. If you lose it, open the client in Google Cloud and add a new secret.

### B. Switch on the two APIs

Make sure your new project is selected at the top of the page, then press **Enable** on both:

- Google Calendar API: https://console.cloud.google.com/apis/library/calendar-json.googleapis.com
- Google Tasks API: https://console.cloud.google.com/apis/library/tasks.googleapis.com

### C. Put the keys in `.env`

```
GOOGLE_CLIENT_ID=123456789-abcdef.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-xxxxxxxxxxxx
```

Restart the server, press **Sign in with Google** and accept every permission box.

> Personal mode is not offered for your account? Use the classic setup instead. In Google Auth Platform choose **Get started** and audience **External**. Under **Audience** add yourself as a test user. Under **Clients** create the same Web application client. Then press **Publish app** on the Audience page; while an app stays in "Testing", Google ends your login every 7 days. After publishing, Google shows "Google hasn't verified this app" at sign-in. Press **Advanced**, then **Go to Nova Hub**. That is normal for a personal app.

## 3. Run it

| Command | What it does |
| --- | --- |
| `npm run dev` | Development. The page reloads when you edit the code. |
| `npm run build`, then `npm start` | Everyday use. Faster and lighter. Run `npm run build` again after changing the app. |
| `npm test` | Runs the automatic tests. |
| `npm run lint` | Checks the TypeScript types. |

The server prints two addresses:

```
Open it:        http://localhost:3000
ESP32 address:  http://192.168.1.20:3000   (same Wi-Fi as this computer)
```

- The first time, macOS asks whether `node` may accept incoming connections. Choose **Allow**, otherwise the ESP32 cannot reach the server.
- The Nova gets new data only while the server is running and the computer is awake on the same Wi-Fi. Alarms already stored on the Nova keep ringing without the server, as long as the Nova keeps its power (section 5J).
- Give your computer a fixed address in the router settings (a "DHCP reservation"), otherwise the ESP32 address can change.

## 4. Pair the ESP32

Open the **Nova** tab and look at **Connect your Nova**. It shows the **server address** and the **device token**. Enter both on the Nova's setup page (section 5 shows how to build the Nova and open that page). The card then ticks off three checks: Google Calendar and Tasks, Nova check-in and Nova clock. **Create a new token** gives you a new token when you want to cut off a device. The Nova then needs the new token on its setup page.

## 5. Build the Nova (ESP32)

The Nova is an ESP32 board with a small screen, three buttons and a speaker. Its software is the Arduino sketch in `firmware/nova/`. It shows your day, rings your alarms by itself and runs a focus timer.

### A. Parts

| Part | Notes |
| --- | --- |
| ESP32 DevKit V1 | The common 30-pin ESP32 board. The Arduino IDE calls it **ESP32 Dev Module**. |
| 16x2 character LCD with an I2C backpack | Four pins: GND, VCC, SDA, SCL. |
| 3 push buttons | Plain momentary buttons. No resistors needed. |
| MAX98357A amplifier board and a 4 to 8 ohm speaker | For the alarm sound. A passive buzzer, or no sound at all, also works (see 5I). |
| Breadboard, jumper wires, USB cable that carries data | A computer or any 5 V USB charger powers the Nova. |

### B. Wiring

| Part | Pin | Connect to |
| --- | --- | --- |
| LCD backpack | SDA | GPIO32 (D32) |
| | SCL | GPIO33 (D33) |
| | VCC | VIN (5 V, the LCD needs 5 V) |
| | GND | GND |
| Button A | one leg | GPIO23 (D23) |
| Button B | one leg | GPIO22 (D22) |
| Button C | one leg | GPIO4 (D4) |
| Buttons A, B and C | other leg | GND |
| MAX98357A | BCLK | GPIO18 (D18) |
| | LRC | GPIO19 (D19) |
| | DIN | GPIO21 (D21) |
| | VIN | VIN (5 V) or 3V3. 5 V is louder. |
| | GND | GND |
| | SD and GAIN | Leave unconnected |
| Speaker | both wires | The + and - outputs of the MAX98357A |

The ESP32 has its own pull-up resistors, so each button goes only between its pin and GND. A passive buzzer would go between GPIO5 and GND (see 5I). All pins can be changed in `config.h`.

The pins are grouped by side of the DevKit board: the buttons and the amplifier use D4 and D18 to D23 (one side), and the LCD uses D32 and D33 (the other side). None of them is a boot pin, and GPIO16 and GPIO17 are not needed.

### C. Install the tools and upload

1. Install the Arduino IDE 2 from https://www.arduino.cc/en/software.
2. Add the ESP32 boards. Open **Preferences** (macOS: **Arduino IDE > Preferences**, Windows and Linux: **File > Preferences**) and paste `https://espressif.github.io/arduino-esp32/package_esp32_index.json` into **Additional boards manager URLs**. Then open **Tools > Board > Boards Manager**, search for `esp32` and install **esp32 by Espressif Systems**, version 3.x (the firmware is built with 3.3.12).
3. Open **Sketch > Include Library > Manage Libraries**, search for `ArduinoJson` and install the one by Benoit Blanchon, version 7 (not 6). Nothing else is needed.
4. Open `firmware/nova/nova.ino` (**File > Open**). The other files of that folder open as tabs. Keep them together.
5. In the **Tools** menu choose:
   - **Board**: ESP32 Dev Module
   - **Partition Scheme**: Huge APP (3MB No OTA/1MB SPIFFS). This is required. The program is a little bigger than the app space of the default scheme, so without it the IDE stops with "Sketch too big". If you want to update the Nova over Wi-Fi later (section 5M), choose **Minimal SPIFFS (1.9MB APP with OTA/190KB SPIFFS)** instead: it has two program slots and is big enough for this program.
   - **Port**: the USB port of your ESP32
6. Press **Upload** (the arrow). If the IDE stays at "Connecting....", hold the **BOOT** button on the board until the upload starts.
7. Open **Tools > Serial Monitor** and set **115200 baud**. The Nova writes what it does there, one line at a time, starting with a tag such as `[nova]`, `[net]` or `[portal]`.

### D. First start and setup

Before you start, open the web app on your computer, go to the **Nova** tab and look at **Connect your Nova**. Copy the server address and the device token to your phone (for example into a note). The phone has no internet while it is on the Nova's own network.

1. Power the Nova. The screen shows `NOVA HUB v1.0` and `STARTING...` for a moment.
2. A new Nova has no Wi-Fi, server address or token yet, so it opens its own setup network by itself. The screen shows four messages in turn, three seconds each: `JOIN THIS WIFI:` with the name `Nova-Hub`, `PASSWORD:` with 8 random letters and digits (new every time), `OPEN IN BROWSER:` with `192.168.4.1`, and `PRESS C TO EXIT`.
3. On your phone join the Wi-Fi `Nova-Hub` with that password. The setup page opens by itself. If it does not, open `http://192.168.4.1` in the browser.
4. Fill in the page and press **Save**:
   - **Wi-Fi network**: pick your home Wi-Fi from the list or type its name. Only 2.4 GHz networks work.
   - **Wi-Fi password**: the password of that network.
   - **Server address**: the "ESP32 address" the server prints, for example `http://192.168.1.20:3000`. Not `localhost`: for the Nova that is the Nova itself.
   - **Device token**: the token from **Connect your Nova**.
5. The phone shows "Saved. The Nova is connecting to your Wi-Fi now." Two seconds later the Nova closes the setup network and joins your Wi-Fi. After a few seconds the screen shows the time and your day, and the card in the web app ticks **Nova check-in** and **Nova clock**.

To change the Wi-Fi, the server address or the token later, hold C for 3 seconds (or hold C while you plug in the power, until the setup messages appear) and repeat steps 3 to 5. The page shows the saved Wi-Fi name and server address. It never shows a saved password or token: leave those two fields empty to keep them. The setup network of a new Nova stays open until you press Save or C. One you opened yourself closes by itself after 15 minutes without a phone using it.

### E. Buttons

Press means let go within 0.7 seconds. Hold means keep pressing: the Nova acts at 0.7 seconds (or at 3 seconds) without waiting for you to let go.

| Button | Press | Hold 0.7 s | Hold 3 s |
| --- | --- | --- | --- |
| A | Next page | Previous page | |
| B | Action of the page (next table) | Reset the timer (Home and Timer page) | |
| C | Sync with the server now | | Open the setup hotspot |

| Page | What B does |
| --- | --- |
| Home, Timer | Start or pause the timer |
| Schedule, Tasks, Habits | Next item |
| Weather, Status | Next part (Weather has two parts, Status has three) |
| Brief | Read the briefing again from the start |
| Alarm | Nothing |

| Situation | A | B | C |
| --- | --- | --- | --- |
| An alarm rings | Stop it and show the briefing | Snooze for 5 minutes | Stop it |
| Hotspot mode | Nothing | Nothing | Leave hotspot mode |
| Bluetooth mode | Nothing | Nothing | Leave Bluetooth mode |

- While an alarm rings, holding any button also stops it (without the briefing).
- When the screen has dimmed because nobody pressed a button, the first short press only wakes it.

### F. What the screen shows

The A button walks through nine pages, then starts again:

| Page | What it shows |
| --- | --- |
| Home | Time, temperature and weather on the top row. The bottom row shows the timer while it is in progress, otherwise your current or next event, otherwise your open tasks and habits. |
| Schedule | Today's events of your main Google Calendar that are not over, one by one: time range and count on the top row, title below. |
| Weather | Temperature, feels-like and place. The other part shows high, low, rain chance and wind. |
| Tasks | Number of open tasks in your first Google Tasks list, then the first three, one by one. |
| Habits | Habits done out of total, then the ones still to do, one by one. |
| Timer | `FOCUS` or `BREAK`, the time left and a hint for B. |
| Alarm | The next alarm: time and name. |
| Brief | The day's briefing, two lines at a time, a new page every 3 seconds or so. |
| Status | Wi-Fi name and IP address. The next part shows the server state and how long ago the last sync was. The last part shows the software version and the Wi-Fi signal. |

```
12:30 24C PARTL
13:00 Standup
```

The Home page with weather, as it looks on the screen.

- A bottom row longer than 16 characters waits a moment and then scrolls.
- After 20 seconds without a button press the Nova flips through Home, Schedule, Weather, Tasks and Habits by itself, 7 seconds each. The Timer page joins in while a timer is in progress. Alarm, Brief and Status are not part of this: leave the Nova on one of them and it goes back to Home.
- A `!` in the last column of the top row means the Nova shows old data: the server has not answered for 30 seconds or more (**Watchdog Timeout** in the **Connectivity** tab can make this longer). A top row that is completely full, such as on the Timer page, has no room for it.
- Until the server has answered once, the Home page says `SYNCING...` or `OFFLINE`.

### G. Alarms and the timer

**Alarms.** Set them in the web app (**Essentials** tab, **Alarms**). The Nova keeps up to 20 in its own memory and watches its own clock, so an alarm rings every day at its time even when the browser is closed, the server is off or Wi-Fi is down. Each alarm has one of five tones (Warm Chime, Soft Bell, Gentle Pulse, Dawn Birds, Classic Beep) and can grow louder slowly. **Test on Nova** rings it at once.

- While it rings the screen shows `*** WAKE UP! ***`, then the alarm name and `A:BRIEF B:SNOOZE` in turn, and the backlight is on.
- **A** stops it and shows the day's briefing on the screen. The Nova does not speak: the briefing is text only, two lines at a time. **B** snoozes for 5 minutes, then it rings again. **C** stops it.
- If nobody touches it, it stops by itself after 10 minutes.
- An alarm rings only in its own minute. If the Nova is off or does not know the time yet at that moment, the alarm is skipped for that day.
- The Nova tells the server when an alarm rings, is stopped or is snoozed. When you stop or snooze it on the Nova, the web app clears its own alarm banner.

**Timer.** The lengths come from the web app (**Essentials** tab, 25 minutes focus and 5 minutes break to start with). Press B on the Home or Timer page to start or pause, hold B to reset. When a phase ends the Nova plays a chime, jumps to the Timer page and shows `FOCUS DONE` or `BREAK DONE` for 3 seconds. The next phase is ready and waits for B. The timer buttons in the web app control the Nova's timer too. The timer runs on the Nova and is forgotten when the power is cut.

**Everyday sounds.** Besides alarms the speaker makes a few quiet sounds. All are on by default and are set in the web app (**Nova** tab, **Nova sounds**):

- **Button clicks:** a soft tick per button (A, B and C each have their own pitch).
- **Message ping:** a short ping when a message from the app appears on the screen.
- **Meeting reminder:** a gentle chime a few minutes before a meeting (1 to 30 minutes, 5 to start with). It rings once per meeting.
- **Focus sound:** quiet brown noise while a focus session runs. It stops on a pause, a break and a reset.
- **Mute switch:** the switch at the top turns all of these off at once, and the timer-end chime too. **Alarms always ring**, so a muted Nova never sleeps through one.
- **Volumes:** one slider for the cues and one for the focus sound. The cue volume never goes above **Max volume** of the alarms.

### H. Modes you can start from the web app

The **Connectivity** tab controls the Nova's network. **Send Wi-Fi List to Nova** replaces the Nova's saved networks with your list. The Nova keeps up to 8 and tries them best first. One button starts the hotspot mode. The Nova receives a command only while it is online.

| Mode | Start | What happens | Leave |
| --- | --- | --- | --- |
| Hotspot | **Start Hotspot**: a name, a password of at least 8 characters (empty means an open network with no password) and what a phone opens when it joins (see below) | The Nova **stays on your Wi-Fi** and also makes its own network. Phones that join it see a short info page at `192.168.4.1`. There is no setup form, so nobody can change the Nova's Wi-Fi from it. | **Stop** in the app (or a restart of the Nova) |

Because the Nova stays online, the app keeps working and the **Stop** button reaches it. The hotspot shares the Wi-Fi channel of your router, so the Nova must be on a 2.4 GHz network. The separate **setup hotspot** (hold C for 3 seconds, or hold C while powering on) still turns the Wi-Fi off and opens the setup page with a random password shown on the screen. Leave it with button C or Save.

**Bluetooth speaker (optional, not in the app).** The web app has no Bluetooth button. The firmware still contains a Bluetooth speaker mode that is switched off. It needs the MAX98357A amplifier, the Huge APP partition scheme, and `NOVA_BT_SPEAKER` set to `1` in `config.h`. Nothing in the app starts it.

#### What a phone opens when it joins the hotspot

In the hotspot form, **When a phone joins** has three choices:

- **Default redirection:** phones open the Nova's own page. It is stored in the Nova's program (`firmware/nova/nova_landing_page.h`, made from `docs/index.html`), so it works with no internet.
- **Custom link:** phones are sent to a web address you type. They need internet to open it, and the Nova does not pass internet through to them.
- **No redirection:** nothing opens by itself. The Nova answers the "is there internet?" checks that phones send, so no sign-in page pops up.

This only applies while the Nova is on your home Wi-Fi. The setup hotspot (hold C for 3 seconds) always shows the setup page. After changing `docs/index.html`, run `python3 firmware/nova/tools/make_landing_page.py` and flash the Nova again.

### I. Options in `config.h`

`config.h` is in the sketch folder. Change a line, save and upload again.

| Option | Default | Meaning |
| --- | --- | --- |
| `PIN_I2C_SDA`, `PIN_I2C_SCL` | 32, 33 | LCD wires |
| `LCD_I2C_ADDRESS` | `0x27` | LCD address. The Nova also tries `0x3F` by itself. |
| `PIN_LCD_BACKLIGHT_PWM` | -1 | A GPIO number lets the Nova really dim the backlight: that pin drives it through a transistor. -1 is the plain backpack: the backlight is only on or off. |
| `PIN_BTN_A`, `PIN_BTN_B`, `PIN_BTN_C` | 23, 22, 4 | Buttons |
| `NOVA_AUDIO` | `NOVA_AUDIO_I2S` | `NOVA_AUDIO_I2S`: MAX98357A and speaker. `NOVA_AUDIO_BUZZER`: passive buzzer on `PIN_BUZZER`. `NOVA_AUDIO_NONE`: no sound at all, everything else still works. |
| `PIN_I2S_BCLK`, `PIN_I2S_LRC`, `PIN_I2S_DIN` | 18, 19, 21 | Amplifier wires |
| `PIN_BUZZER` | 5 | Buzzer wire (the other leg goes to GND) |
| `NOVA_BT_SPEAKER`, `NOVA_BT_NAME` | 0, `"Nova Hub"` | Bluetooth speaker mode on (1) or off (0), and the name your phone sees |
| `NOVA_SETUP_SSID`, `NOVA_SETUP_PASSWORD_LENGTH` | `"Nova-Hub"`, 8 | Name of the setup hotspot and length of its random password |
| `NOVA_HOSTNAME` | `"nova-hub"` | The Nova's name on your router |
| `NOVA_AUTO_START_MS`, `NOVA_PAGE_AUTO_MS` | 20000, 7000 | Pages start turning after this many milliseconds without a button press, then change this often |
| `NOVA_LONG_PRESS_MS`, `NOVA_VERY_LONG_PRESS_MS` | 700, 3000 | How long to hold a button |
| `NOVA_HOTSPOT_IDLE_EXIT_MS` | 15 minutes | A hotspot that nobody uses closes itself |

With the plain backpack the backlight is on when the brightness is 25 percent or more and off below that. The default night brightness is 15 percent, so the screen goes dark from 22:00 to 07:00, and after a minute without a button press during the day. A press wakes it by day but not at night. If you want it lit at night, set **Night brightness** to 25 or more (**Nova** tab, **Auto-Dim LCD**) or switch auto-dim off. A ringing alarm always lights it.

### J. Limits

- **No clock chip.** The Nova forgets the time when the power is cut. After a restart it needs Wi-Fi once to learn the time, from the internet or, if that is not reachable, from the server. Until then alarms cannot ring and the Home page shows `--:--`.
- **Time zone.** The Nova has no time zone list. It uses the offset from UTC that the server sends (taken from your browser's time zone, daylight saving included) and learns a new offset at its next sync.
- **Plain text.** The screen shows plain ASCII. Accents become plain letters, emoji and other alphabets (Hindi, Chinese and so on) are dropped. The briefing is shown, not spoken.
- **2.4 GHz Wi-Fi only.** The ESP32 cannot join a 5 GHz network.
- **Passwords are stored in plain text.** Wi-Fi passwords and the device token sit unencrypted in the ESP32's flash memory. Whoever holds the board can read them. If it is lost, press **Create a new token**. To wipe a board, upload once with **Tools > Erase All Flash Before Sketch Upload** set to Enabled, then set it back to Disabled.
- **Plain http at home.** At home the Nova talks to the server over plain `http`, so the token and any Wi-Fi list you send from the web app cross your home network unencrypted. For a server on the internet use an `https://` address (see "Moving to a real host").
- **The web app does not follow the Nova's timer.** The web app can start, pause and reset the Nova's timer, but it does not see the timer or the buttons you press on the Nova. It only hears when a phase ends.

### K. If something is wrong

| What you see | What to do |
| --- | --- |
| The screen is blank, dark, or shows blocks or odd characters | Turn the small contrast screw on the back of the I2C backpack slowly until letters appear. Check the wires: VCC to VIN (5 V), GND, SDA to GPIO21, SCL to GPIO22. The Serial Monitor says `LCD not found` when nothing answers. The Nova tries the addresses `0x27` and `0x3F`; if yours is different, set `LCD_I2C_ADDRESS` in `config.h`. A dark screen can also be the night dimming (see 5I). |
| No sound | Check the amplifier wires (GPIO18, 19 and 21) and that the speaker sits on the + and - outputs. Leave SD and GAIN open and try 5 V (VIN). Check that `NOVA_AUDIO` in `config.h` is not `NOVA_AUDIO_NONE`. Check **Max volume** in the web app (**Essentials** tab, **Alarm Sound**). **Test on Nova** rings an alarm at once. In Bluetooth mode the amplifier belongs to Bluetooth. |
| The IDE says "Sketch too big" | Choose **Tools > Partition Scheme > Huge APP (3MB No OTA/1MB SPIFFS)** and upload again. |
| The upload fails with "Failed to connect" | Use a USB cable that carries data. Hold the **BOOT** button on the board while the IDE shows "Connecting....". If it still fails, set **Tools > Upload Speed** to 115200. |
| The Nova never checks in | Open the Status page (hold **A** on the Home page) and press **B** once to see the server state. The table below says what each message means. |
| The time is `--:--` or wrong | `--:--` means the clock is not set yet. The Nova takes the time from the internet after it joins Wi-Fi, or from the server if the internet is not reachable. A wrong hour is the time zone: the Nova uses the one your browser reported to the server, so open the web app once in a browser that has the right time zone (until then the Nova shows UTC). After a daylight saving change the Nova follows at its next sync. |
| The setup page does not open on the phone | Open `http://192.168.4.1` by hand (with `http://`, not `https://`). Turn off mobile data, VPN and private DNS for a moment. If the phone asks whether to stay on a Wi-Fi without internet, say yes. Check that you joined `Nova-Hub` with the password shown on the screen. |
| `BAD TOKEN` on the Status page | The token on the Nova is not the one the server expects. It changes when you press **Create a new token** or delete the server's `data/` folder. Copy the token again from **Connect your Nova**, hold C for 3 seconds and paste it on the setup page. Leave the Wi-Fi fields as they are. |
| Anything else | Open the Serial Monitor (115200 baud). The Nova logs what it does, for example `[net] server: NO SERVER (-1)`. |

What the server part of the Status page can say:

| Top row | Meaning | What to do |
| --- | --- | --- |
| `SERVER OK` | All fine. | |
| `NO WIFI` (or `WIFI OFFLINE` on the Wi-Fi part) | The Nova is not on your Wi-Fi. | Is it a 2.4 GHz network and is the password right? Hold C for 3 seconds and enter the Wi-Fi again. |
| `NO SERVER` | Wi-Fi works but the server does not answer. | Is the server running and the computer awake on the same Wi-Fi? Does the macOS firewall allow `node`? Is the server address the one the server prints (not `localhost`)? Open that address in your phone's browser: it should show Nova Hub. |
| `BAD TOKEN` | The server does not know this token. | See the row above. |
| `WAIT CLOCK` | The server address starts with `https://` and the Nova does not know the date yet. | Wait for the internet time. The Wi-Fi needs internet access. |
| `SERVER ERROR` or `BAD REPLY` | The server answered with an error, or with something that is not Nova Hub. | Look at the server's window for errors. Check that the address leads straight to Nova Hub and not to a login page of a proxy. |

### L. For developers

Run these in `firmware/nova`:

| Command | What it does |
| --- | --- |
| `test/run_tests.sh` | Builds and runs the firmware tests on your computer, no ESP32 needed. Add a test name to run one, for example `test/run_tests.sh test_ui`. Needs a C++17 compiler and ArduinoJson. |
| `./build.sh` | Compiles the whole sketch with `arduino-cli` (it comes with the Arduino IDE) and the Huge APP scheme. Nothing is uploaded. |
| `test/compile_variant.sh bt NOVA_BT_SPEAKER=1` | The same, with options of `config.h` changed in a scratch copy (here: Bluetooth on). The first word only keeps builds apart. |

The files named `nova_*` contain no Arduino code, so their tests run on your computer. The others (`app`, `net`, `portal`, `storage`, `hw_*`, `bt_speaker`) talk to the hardware. They are compiled by the commands above and can only be tried on a real Nova. If the scripts cannot find `arduino-cli` or your Arduino libraries folder, set `ARDUINO_CLI` or `NOVA_LIBRARIES` (for the tests: `ARDUINOJSON_DIR`). `test/fixtures/sync_response.json` is a real answer of the server. `npm test` in the project root fails when the server's answer changes: refresh the file with `UPDATE_FIXTURE=1 npm test` and run the firmware tests again.

### M. Updating the Nova over Wi-Fi (OTA)

After the first upload by USB you can send new firmware through the server. The Nova downloads it over your Wi-Fi, checks it and restarts. The server keeps one image at a time in `data/firmware/`.

**One time, by USB.** The Nova can only update itself over Wi-Fi if the firmware it already runs knows how. So the first OTA-capable firmware must still be uploaded by USB (section 5C). In **Tools > Partition Scheme** choose **Minimal SPIFFS (1.9MB APP with OTA/190KB SPIFFS)**: the Nova needs two program slots (one runs while the other receives the update). The Huge APP scheme has no second slot, so OTA does not work with it. The image must be at most 1,900,000 bytes (the server refuses a bigger one).

**Every update:**

1. Change the sketch, then in the Arduino IDE choose **Sketch > Export Compiled Binary**. The IDE writes the files into the `build` folder inside the sketch folder (`firmware/nova/build/...`).
2. Use the file named like `nova.ino.bin`. Do **not** use `nova.ino.bootloader.bin`, `nova.ino.partitions.bin` or the one with `with_bootloader` or `merged` in its name: they are not an update, and the server rejects them where it can tell (it expects a complete application image, at least 100 KB, starting with the byte `0xE9` and carrying its application description).
3. In the web app open **Settings > Nova firmware**. Choose the file, type a version such as `1.2` (up to 16 letters, digits, dot, dash or underscore) and an optional note, and press **Upload**. The version should change with every build: the Nova reports its own version, and the server refuses to install the same version twice unless you press **Install again**.
4. Press **Update**. The Nova must be online. The screen of the Nova shows the progress; the app shows `queued`, `running` and then `ok` once the Nova restarted on the new version.

What can go wrong:

- **Failed**: the app shows a short reason from the Nova (for example a download or checksum problem). The Nova keeps running its old firmware. Try again.
- **No answer from the Nova**: an update that is queued or running for 10 minutes without any news is marked failed. Check the Nova's power and Wi-Fi, then press **Update** again.
- **Rollback**: a new image that does not start properly is replaced by the previous one by the Nova itself. Details of the rollback depend on the firmware version (see the notes in `firmware/nova`).
- The server stores the image under `data/firmware/` (`nova.bin` and `meta.json`). **Delete** in the app removes it. The Nova checks the SHA-256 the server sends before it installs anything.

The web routes behind this: `GET /api/firmware`, `POST /api/firmware?version=1.2&notes=...` (raw body, `Content-Type: application/octet-stream`) and `DELETE /api/firmware` need a signed-in session. The Nova itself downloads from `GET /api/esp32/firmware/nova.bin` with its device token (at most 10 times a minute).

### N. Sending text to the Nova's LCD

You can show a short message on the Nova's screen from the web app. Each of the two lines holds 16 characters of plain text: accents become plain letters, emoji and other alphabets are dropped, and longer text is cut off. At least one line must contain text. You pick how long the Nova shows it (2 to 60 seconds, 8 by default). The message appears as a notice and nothing is saved on the server or the Nova. The Nova must be online: a message that waits more than two minutes is dropped. The server accepts one message per second.

For your own scripts the command goes through the same route as the buttons of the app (`POST /api/nova/commands`, signed in):

```json
{ "command": "LCD_MESSAGE", "payload": { "top": "Dinner at 7", "bottom": "Bring bread", "seconds": 10 } }
```

## AI suggestion preferences

With a `GEMINI_API_KEY` the daily briefing is written by Gemini. In the app you can add a short text (up to 400 characters) that steers the style and focus of the suggestions, for example `Short and calm. Focus on health and my evening class. No jokes.` The text is saved with your other settings.

- It is only a style hint. It never changes the rules of the briefing: the answer is still plain ASCII text that fits the Nova's screen (at most 280 characters spoken or scrolled), and the text cannot make the AI reveal or change its instructions. Characters that could fake a section of the prompt (for example `<<<`, `>>>`, three backticks or dashes in a row) are removed.
- When you change the text, the next briefing is made fresh. The usual limit still holds: one new briefing per minute.
- Empty text means the briefing works as before.
- `GEMINI_MODEL` in `.env` picks the model that is asked first (for example `gemini-3.5-flash-lite`); `GEMINI_FALLBACK_MODEL` is tried when the first one is busy or out of quota.

## Use it on your phone

Google only accepts `localhost` or a real `https://` address as the place to return to after sign-in, so `http://192.168.1.20:3000` cannot be used to sign in on a phone. You need an https address. The free way that needs no domain is Tailscale:

1. Install Tailscale on the computer and on the phone and sign in with the same account.
2. In the Tailscale admin console, open **DNS** and turn on **HTTPS Certificates**.
3. On the computer run `tailscale serve --bg 3000`. It prints an address like `https://my-mac.tail1234.ts.net`. Only your own devices can open it. (`tailscale funnel` would make it public, which you do not need.)
4. In `.env` set `APP_URL=https://my-mac.tail1234.ts.net`. In Google Cloud, add `https://my-mac.tail1234.ts.net/auth/google/callback` to the client's redirect URIs. Restart the server.
5. Open that address on the phone and choose **Add to Home screen**.

If Google refuses the `ts.net` address, use a domain you own instead. The ESP32 keeps using the plain `http://` address on your home Wi-Fi.

## Android app

The `android/` folder is a Capacitor app: the same web app, bundled inside an APK, that talks to your hosted server (it defaults to `https://nova-sanjay.duckdns.org`; set `VITE_API_BASE` when you build to use another address). The server must be reachable over HTTPS and must allow the app origin (`APP_ORIGINS`, default `https://localhost,capacitor://localhost`, see [Settings](#settings-env)).

- **Sign-in:** the app opens Google in the phone's browser and comes back through the link `novahub://auth`. The server gives the app a one-time code that only the app that asked for it can exchange (PKCE), then a session token the app keeps privately. **Sign out** ends the session on every device.
- **Alerts:** your alarms (every day at their time) and a reminder before each meeting are scheduled as phone notifications, so they work when the app is closed. Android asks for the notification permission the first time.
- **Widget:** add the **Nova Hub** widget to the home screen to see the next alarm and the next meeting.
- **Icon:** a white background with the dark N.

Build it (needs the Android SDK and a JDK 21; on a Mac `brew install openjdk@21`):

```bash
android-tools/build-apk.sh            # debug APK: android/app/build/outputs/apk/debug/app-debug.apk
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

For a release build create `android/keystore.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`; it is git-ignored) and run `android-tools/build-apk.sh release` (APK) or `bundle` (AAB for Google Play). Never commit a keystore.

## Moving to a real host

The server must stay on all the time for the Nova to refresh while your computer is off. There is no option that is free, always on and keeps its data without a catch:

| Option | Cost | Catch |
| --- | --- | --- |
| Your own computer (as above) | Free | Only works while it is awake. |
| Raspberry Pi or old PC at home, plus Tailscale | Hardware only | Best long-term choice. You maintain it. |
| Small cloud server (VPS) | A few dollars a month | Simplest way to run 24/7. |
| Oracle Cloud "Always Free" VM | Free | Needs a card to sign up. Oracle may reclaim a VM that stays idle. |
| Render free web service | Free | Its disk is wiped on every restart, so the Google login and device token are lost. Not suitable. |

For a beginner there are two good routes: **A, a small rented server with Docker and Caddy** (you stay in control) or **B, a hosting platform such as Fly.io, Railway or Render** (no server to look after, but check that the plan has a disk that survives restarts).

> Route A (a small server with Docker Compose and Caddy) has been run end to end on a cloud VM with HTTPS. Route B (Fly.io, Railway, Render) was not tested here; compare with each provider's current documentation. If a Docker step fails, `docker compose logs nova-hub` says why; the server prints what to fix in plain words.

### What changes on a real host

- The address is a public `https://` one, for example `https://nova.example.com`. You set it as `APP_URL`, and the same address plus `/auth/google/callback` goes into Google Cloud.
- A **reverse proxy** (Caddy in route A, the platform in route B) handles https and forwards to the server. Tell the server about it with `TRUST_PROXY=1`, or every visitor looks like the proxy and shares one rate limit.
- The data folder (`DATA_DIR`) must be on a **persistent disk or volume**. In the Docker image it is `/data`.
- Set `ALLOWED_EMAILS=you@gmail.com`. Without it the first Google account that signs in becomes the owner, and on the internet that might not be you. The server also refuses to start with `DEMO_MODE=true` on a public address.
- Run **one copy** of the server. It keeps the Nova's command queue in memory, so two copies would split it.
- The server prints a plain-words message and stops when a setting is wrong (for example a short `SESSION_SECRET`). Notes about weaker settings are printed and the server still starts.

### Route A: small server (VPS) with Docker and Caddy

1. Rent a small Linux server (Ubuntu, 1 GB memory is enough) and note its IP address. Buy or use a domain and add a DNS record of type **A**: `nova.example.com` to that IP address.
2. Log in with SSH and install Docker (the official installer: `curl -fsSL https://get.docker.com | sh`). Open only the ports the server needs: `sudo ufw allow 22 && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw enable`.
3. Put the project on the server, without secrets and big folders. From your computer: `rsync -av --exclude node_modules --exclude dist --exclude data --exclude .env --exclude firmware ./ user@SERVER-IP:~/nova-hub/` (run it inside the `nova-hub` folder).
4. On the server: `cd ~/nova-hub && cp .env.example .env && nano .env`. Fill in at least:
   - `APP_URL=https://nova.example.com` and `DOMAIN=nova.example.com` (Caddy uses `DOMAIN` to get the certificate)
   - `TRUST_PROXY=1`
   - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAILS=you@gmail.com`
   - `SESSION_SECRET`: run `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` on your computer and paste the result
   - optional `GEMINI_API_KEY`
5. Do the Google Cloud changes below.
6. Start everything: `docker compose --profile https up -d --build`. Caddy fetches a free Let's Encrypt certificate by itself; this needs ports 80 and 443 open and the DNS record in place.
7. Check it: open `https://nova.example.com/healthz` (it shows `{"status":"ok",...}`), then open `https://nova.example.com`, sign in with Google and look at the **Nova** tab. `docker compose logs -f nova-hub` shows what the server does (no tokens are logged).
8. Point the Nova at the new address (below).

Update later with `git pull` or `rsync` again and `docker compose --profile https up -d --build`. Stop with `docker compose --profile https down` (your data stays in the volume `nova-data`).

### Route B: Fly.io, Railway or Render

All three can build the `Dockerfile` and give you an `https://` address. What you must get right is the same everywhere:

1. **A persistent volume mounted at `/data`.** Without it the Google login and the device token vanish at every restart. Render's free web service has no such disk; check the current plans of each provider before you choose.
2. **Always on, one instance.** Turn off "sleep when idle" and "scale to zero": the Nova checks in every few seconds and needs an answer at any hour.
3. **Environment variables** (the platform's settings page or secrets): `APP_URL` (the `https://` address the platform gives you, or your own domain), `TRUST_PROXY=1`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAILS`, `SESSION_SECRET`, optional `GEMINI_API_KEY`. Do not set `PORT` or `DATA_DIR`: the image uses `3000` and `/data`, and most platforms set `PORT` themselves.
4. **Health check path** `/healthz` if the platform asks for one.

Fly.io as an example (the settings names can change, so compare with Fly's current documentation): run `fly launch --no-deploy` in the project, create the volume with `fly volumes create nova_data --size 1`, and in the generated `fly.toml` add

```toml
[mounts]
  source = "nova_data"
  destination = "/data"

[http_service]
  internal_port = 3000
  force_https = true
  auto_stop_machines = "off"
  min_machines_running = 1
```

Then `fly secrets set GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... ALLOWED_EMAILS=... SESSION_SECRET=...`, add `APP_URL` and `TRUST_PROXY` under `[env]` in `fly.toml`, and run `fly deploy`. Keep one machine (`fly scale count 1`).

### Google Cloud changes

1. Open https://console.cloud.google.com/auth/clients and open your Nova Hub client.
2. Under **Authorized redirect URIs** press **Add URI** and enter `https://nova.example.com/auth/google/callback` (your real domain, no trailing slash, exactly as in `APP_URL`). You may keep the `http://localhost:3000/auth/google/callback` one for tests. Save. Google can take a few minutes to accept it. The server's route is `/auth/google/callback`.
3. **Do not let the login expire after 7 days.** A project in Personal mode does not expire. A classic External project that is still in "Testing" does: open https://console.cloud.google.com/auth/audience and press **Publish app** (see step 2 of this README for the "Google hasn't verified this app" screen, which is normal for a personal app). See also Troubleshooting, "Signed out again after a week".
4. Nothing else changes: the same client ID and secret keep working, and no "JavaScript origins" are needed because the server does the sign-in.

### Keep your login: move the data folder

If you copy your existing `data/` folder to the new host, you do not have to sign in again, and the Nova keeps its device token (so only its server address changes). If you do not copy it, sign in once on the new address and copy the **new** device token to the Nova.

- Docker: stop the app (`docker compose stop nova-hub`), copy the folder in, then start it: `docker volume ls` shows the volume name (`nova-hub_nova-data`), and `docker run --rm -v nova-hub_nova-data:/data -v "$PWD/data":/from alpine sh -c "cp -a /from/. /data/ && chown -R 1000:1000 /data"`.
- Without Docker: copy `data/` next to the project and keep `DATA_DIR` pointing at it. Check that the user running the server can write to it.
- `data/secret.key` only signs login cookies. When you set `SESSION_SECRET` instead, that file is not used, and everybody signs in again once if you change it.

### Backups

`data/` is everything: `users/` (settings, Google login, device token), `backups/` and `secret.key`. The server writes files safely (a crash cannot leave half a file), keeps up to `BACKUP_KEEP` dated copies of each user file in `data/backups/` (at most one every 6 hours) and restores a damaged user file from the newest copy when it starts. Those copies live on the same disk, so also take one off the machine now and then:

```
docker run --rm -v nova-hub_nova-data:/data -v "$PWD":/out alpine tar czf /out/nova-data-$(date +%F).tgz -C /data .
```

Run it from a weekly `cron` job and download the file. A backup holds the Google refresh token, so treat it like a password. If you restore an old backup, the device token inside it may differ from the one on the Nova (after **Create a new token**): then copy the token again from the **Nova** tab.

### Point the Nova at the new address

1. Hold C for 3 seconds on the Nova (section 5D) and join `Nova-Hub` with your phone.
2. On the setup page set **Server address** to `https://nova.example.com`: no port and no slash at the end. Keep the Wi-Fi. Leave **Device token** empty if you moved `data/`, otherwise paste the new token from the **Nova** tab.
3. Press **Save**. The Nova shows `WAIT CLOCK` until it knows the date (internet time), then `SERVER OK`.

The Nova checks the server's certificate against the certificate authorities built into its software, so a normal certificate (the one Caddy or the platform gets from Let's Encrypt) works and a self-signed one does not. `USE HTTPS` on the Status page means the address was typed with `http://` and the host redirects to https: type `https://`. `NO SERVER` right after the change usually means a wrong domain, DNS that has not spread yet, or a certificate that is not ready. The Nova cannot join Tailscale: it needs your home network's address or a public `https://` address.

## Settings (`.env`)

| Variable | Default | Meaning |
| --- | --- | --- |
| `APP_URL` | `http://localhost:3000` | The address you type in the browser, with no path. Must match the redirect URI in Google, including `http` or `https` and the port. With `https` the login cookie is `Secure` and HSTS is sent. |
| `PORT` | `3000` | Port the server listens on. Hosting platforms usually set it for you. |
| `TRUST_PROXY` | empty | Number of reverse proxies in front of the server (normally `1` on a real host, empty at home). Needed so rate limits and logs see the visitor's address. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | empty | Keys from step 2. Both or neither. |
| `ALLOWED_EMAILS` | empty | Comma-separated Google accounts allowed to sign in. Empty means the first account that signs in owns this server. Always set it on a public address. |
| `SESSION_SECRET` | empty | Optional, at least 32 random characters. Signs the login cookie instead of `data/secret.key`, so logins survive a new data folder. |
| `GEMINI_API_KEY` | empty | Optional. Turns on the AI daily briefing. Create a key at https://aistudio.google.com/apikey. Without it the briefing is a plain summary made locally. |
| `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL` | `gemini-4-hydrogen`, `gemini-3.5-flash-lite` | Optional model names (see https://ai.google.dev/gemini-api/docs/models). If the first model is busy or over its quota, the second one answers. Free keys have daily limits per model; `GEMINI_MODEL=gemini-3.5-flash-lite` is a calm choice for a short briefing. |
| `DATA_DIR` | `./data` | Where settings, the Google login, backups and the device token are saved. On a host this must be a persistent disk (`/data` in Docker). |
| `BACKUP_KEEP` | `10` | Dated copies kept per user in `data/backups/` (one every 6 hours at most). `0` turns backups off. |
| `APP_ORIGINS` | `https://localhost,capacitor://localhost` | Web origins of the Android app that may call `/api` with a token (exact origins, no wildcard). An empty value turns app access off. |
| `DEMO_MODE` | `false` | `true` shows sample calendar and tasks without Google. Refused on a public address. |
| `NODE_ENV` | empty | `production` (the Docker image sets it, and `npm start` does the same) serves the built web app with strict security headers. |
| `DOMAIN` | empty | Only for `docker-compose.yml` with `--profile https`: the domain Caddy gets a certificate for. |

The AI briefing is asked for only when the web app asks for it. The Nova's check-ins never call Gemini. The answer is kept for the day, so it is not asked again unless your schedule, tasks, habits or weather condition change, and then at most once a minute. The text is cut to plain ASCII of about 260 characters for the Nova's screen. If Gemini is unreachable the web app keeps showing the local summary and the server logs the reason (never the key).

A value typed on the command line beats the same value in `.env`.

## Your data and safety

- Everything is stored on the computer that runs the server, in `data/`. The Google refresh token is saved there as readable JSON (file permissions 600), next to the key that signs login cookies. Files are written safely and backed up (see "Backups"). `.env` and `data/` are already in `.gitignore` and `.dockerignore`. Never share or upload them.
- To disconnect Google, remove Nova Hub at https://myaccount.google.com/permissions and delete the `data/` folder.
- Anyone holding the device token can read the schedule summary the Nova shows. Use **Create a new token** in the app if it leaks.
- On your home Wi-Fi the Nova talks to the server over plain `http`, so the token travels unencrypted inside your home network. When the server is online, use `https` only.
- The server limits how often sign-in pages, the Nova's check-in and the web app can be called, refuses oversized requests, sends security headers (no framing, no inline scripts) and writes a request log without tokens, codes or query strings. `/healthz` answers without a login for monitors.
- The Nova keeps its Wi-Fi passwords and the device token unencrypted in its own flash memory. Whoever holds the board can read them (section 5J).

## How the ESP32 talks to the server

The Nova asks the server every 5 seconds. It sends what it is doing and which commands it has finished, and gets back new commands and, when something changed, a fresh snapshot.

```
POST <server>/api/esp32/sync
Authorization: Bearer <device token>
Content-Type: application/json

{
  "status": {
    "connectedWifi": "HomeWiFi", "wifiConnected": true,
    "bluetoothMode": false, "hotspotMode": false, "hotspotSsid": "",
    "ntpSynced": true, "storedAlarmCount": 2, "event": "BOOT"
  },
  "ack": ["cmd-1712345678-a1b2c3"],
  "snapshotRev": 1712345678
}
```

```
{
  "ok": true,
  "serverTimeMs": 1712345679000,
  "pollSeconds": 5,
  "commands": [ { "id": "cmd-...", "timestamp": "...", "command": "POMODORO_START", "payload": {} } ],
  "snapshotRev": 1712345690,
  "snapshot": { ... }          // null when snapshotRev matches what the Nova already has
}
```

- Commands stay queued until their id appears in `ack`, so a missed reply is simply delivered again. Handle every id once. The server sends at most 10 commands per reply and drops commands that are older than 24 hours.
- Commands the Nova has to act on: `WIFI_CONNECT`, `WIFI_PROFILES_SYNC`, `BLUETOOTH_MODE`, `HOTSPOT_MODE`, `POMODORO_CONFIG`, `POMODORO_START`, `POMODORO_PAUSE`, `POMODORO_RESET`, `POMODORO_SWITCH_PHASE`, `ALARM_TRIGGER`, `ALARM_DISMISS`. Alarms, settings and schedule changes reach the Nova inside the snapshot.
- The snapshot is short, ASCII-only text: `dateKey`, `timezone`, `utcOffsetMinutes` (how many minutes the user's wall clock is ahead of UTC right now, daylight saving included), `googleLinked`, `events[]` (start, end, title, allDay), `tasks` (open count and top 3), `habits`, `weather` (or `null`), `briefing` (up to 280 characters), `alarms[]`, `pomodoro` and `config`. The Nova has no time zone list and shows local time with `utcOffsetMinutes` only. Alarms are stored on the Nova and checked against its own NTP clock, so they ring without Wi-Fi. The Nova reads at most 32 KB per reply.
- `status.event` carries one event per request, oldest first: `BOOT`, `WIFI_CONNECTED`, `WIFI_CONNECT_FAILED`, `HOTSPOT_EXITED`, `BLUETOOTH_EXITED`, `ALARM_RINGING`, `ALARM_DISMISSED`, `ALARM_SNOOZED` and `POMODORO_PHASE_DONE`. The server keeps only the newest one (`lastEvent`, `lastEventAt`). The web app acts on `BLUETOOTH_EXITED`, `HOTSPOT_EXITED`, `ALARM_DISMISSED` and `ALARM_SNOOZED`, and only logs `ALARM_RINGING` and `POMODORO_PHASE_DONE`.
- A wrong token returns `401` and the Nova shows `BAD TOKEN`.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| "Google sign-in is not set up yet" | Fill in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env` and restart the server. |
| Google error `redirect_uri_mismatch` | The redirect URI in Google Cloud must equal `APP_URL` plus `/auth/google/callback`, character for character. |
| Google error `client_user_mismatch` | A Personal mode project only accepts the Google account that created it. |
| Google error `access_denied` for an External app | Add your account under Audience, Test users, or publish the app. |
| "Nova Hub needs Calendar and Tasks access" | Sign in again and tick every permission box. |
| "Google would not let Nova Hub stay connected" | Remove Nova Hub at https://myaccount.google.com/permissions, then sign in again. |
| Signed out again after a week | The Google project is still in "Testing". Use Personal mode or publish the app. |
| The Nova never checks in | Same Wi-Fi? Server running? macOS firewall set to allow `node`? Address and token typed correctly? Open the ESP32 address in a phone browser on the same Wi-Fi. It should show Nova Hub. The Nova's own Status page says what is wrong (section 5K). |
| Calendar events are missing | Check that the Google Calendar API is enabled (step 2B). Only today's events of your main calendar that are not over are sent to the Nova. |

## Project layout

```
server/            Express server: Google login, Calendar and Tasks, Nova sync, weather,
                   AI briefing, firmware store (OTA)
src/               React web app (components, services, LCD preview, utils)
public/            Icons, web app manifest and the service worker for browser alerts
firmware/nova/     The Nova: Arduino sketch for the ESP32 (nova.ino) and its host tests
Dockerfile         Multi-stage image for the server and the built web app
docker-compose.yml The app, plus Caddy for automatic HTTPS (profile "https")
.env.example       Every setting with a short note
data/              Created on first run. Your settings and Google login. Keep private.
```

## License

[MIT](LICENSE). The Google login, Calendar, Tasks and Gemini are services of their owners and have their own terms.
