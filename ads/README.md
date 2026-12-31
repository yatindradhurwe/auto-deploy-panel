# AutoDeploy ad videos

| Video | Use it for | Download |
|---|---|---|
| Vertical, 1080 x 1920 | Instagram Reels and Stories, Facebook Reels, WhatsApp Status | [Download MP4](https://github.com/yatindradhurwe/auto-deploy-panel/raw/main/ads/autodeploy-reel-9x16.mp4) |
| Portrait, 1080 x 1350 | Instagram and Facebook feed ads | [Download MP4](https://github.com/yatindradhurwe/auto-deploy-panel/raw/main/ads/autodeploy-feed-4x5.mp4) |
| Mobile screen recording, 780 x 1560 | Plain recording, no captions or music | [Download MP4](https://github.com/yatindradhurwe/auto-deploy-panel/raw/main/ads/screen-recording-mobile.mp4) |
| Desktop screen recording, 1280 x 800 | Plain recording, no captions or music | [Download MP4](https://github.com/yatindradhurwe/auto-deploy-panel/raw/main/ads/screen-recording-desktop.mp4) |

Cover images: [vertical](cover-9x16.jpg), [portrait](cover-4x5.jpg). Panel screenshots: [screenshots/](screenshots).

![Cover](cover-9x16.jpg)

- Panel: https://automate-deployment.yjtechnosoft.com
- WhatsApp enquiries: [+91 62674 91663](https://wa.me/916267491663)

The videos show the real panel interface with demo data. Deployment is sped up, and the video says so.
The music was generated for these videos by `source/music.js`, with no samples or licensed tracks.

## Suggested ad text

**Primary text:** Deploy your website from GitHub to your own server, without the terminal. AutoDeploy sets up the database, domain and HTTPS, and its AI assistant can make changes for you. Questions? WhatsApp +91 62674 91663.

**Headline:** Launch websites without the terminal

**Button:** Send WhatsApp Message, or Sign Up with https://automate-deployment.yjtechnosoft.com/signup

## Rebuilding

`source/` holds the scripts. They need `playwright-core`, `ffmpeg-static`, a Chromium path (set in the scripts) and a copy of `frontend/dist` in `source/site`.
Run `record.js`, `DESKTOP=1 record.js`, then `music.js <seconds> music.wav`, then `compose.js 9x16 out.mp4` or `compose.js 4x5 out.mp4`.
