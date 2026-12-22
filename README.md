# 🎵 Spotify Mod Kit

A one-click installer for a nicer Spotify on Windows: animated lyrics with translation, and the song's music video playing quietly in the background.

<p align="center"><img src="assets/window.png" width="640" alt="Spotify Mod Kit window"></p>

## ✨ What you get

- 🎤 **Beautiful lyrics**: [Spicy Lyrics](https://github.com/Spikerko/spicy-lyrics) with word-by-word animation
- 🌍 **Translation** under every line (Russian by default)
- 📚 **More songs with lyrics**: if Spicy Lyrics has none, they are pulled from [LRCLIB](https://lrclib.net)
- 🔤 **Romanization** turns on by itself for Japanese, Chinese and Korean songs
- 🎬 **Music video background**: the official video plays muted behind the lyrics, in sync with the song
- 🛠️ **Repair button**: if a Spotify update breaks the mod, one click brings it back

## 🚀 Install

1. Install Spotify from [spotify.com/download](https://www.spotify.com/download) (not the Microsoft Store version) and sign in.
2. Download this repo: **Code → Download ZIP**, then unzip it.
3. Double-click **`Spotify Mod Kit.cmd`** and press **Install**.

That's it. No admin rights needed, Spotify restarts by itself.

## 🎬 Music videos

Videos need a free YouTube API key:

1. Open [console.cloud.google.com](https://console.cloud.google.com) and create a project.
2. Search for **YouTube Data API v3** and click **Enable**.
3. Go to **Credentials → Create credentials → API key**. Restrict it to YouTube Data API v3.
4. Paste the key into the window and press **Save key**.

Videos are off until you turn them on. In Spotify, open the lyrics view and use the 🎥 button at the top:

- **Left click**: videos on / off
- **Right click**: pick another video or paste your own YouTube link

The free quota covers about 95 new songs a day. Videos you've already found are remembered.

## 🔄 Update

Download the ZIP again, unzip it over the old folder (your YouTube key in `settings.json` stays) and press **Repair**. If you cloned the repo: `git pull`, then **Repair**.

## 🧰 Buttons

| Button | What it does |
|---|---|
| **Install** | Sets everything up |
| **Repair** | Fixes the mod after a Spotify update |
| **Block updates** | Stops Spotify from updating itself and breaking the mod |
| **Uninstall** | Back to plain Spotify (your settings stay) |
| **Auto-repair** | Checks and fixes the mod every time you sign in to Windows |
| **Diagnostics** | Saves a small report if something goes wrong |

## ❓ FAQ

**The lyrics view looks normal again after an update.**
Open the kit and press **Repair**. Turn on **Auto-repair** if you don't want to think about it.

**I see the normal background for a few seconds before the video.**
That's a YouTube ad playing hidden. The video appears as soon as it's over.

**Can I change the translation language?**
Yes, in the translator settings inside the Spicy Lyrics view.

## 🙏 Built on

[Spicetify](https://spicetify.app) · [Spicy Lyrics](https://github.com/Spikerko/spicy-lyrics) · [Spicy Lyric Translator](https://github.com/7xeh/SpicyLyricTranslator) · [LRCLIB](https://lrclib.net)
