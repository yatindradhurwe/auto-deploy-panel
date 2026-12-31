// Lays the recording into the ad (captions, phone, features, contact card) and encodes MP4.
// node compose.js <9x16|4x5> <out.mp4>            full render
// STILLS=1,5,... node compose.js <format> <prefix>  only stills at those seconds
const { chromium } = require('playwright-core')
const { spawn } = require('child_process')
const path = require('path')
const marks = require('./frames/marks.json')
const desk = require('./framesd/marks.json')
const [fmt, out] = process.argv.slice(2)
const FF = path.join(__dirname, 'node_modules/ffmpeg-static/ffmpeg')
const W = 1080, H = fmt === '9x16' ? 1920 : 1350, FPS = 30
const HOOK = 2.6, UI = marks.end / FPS, DESK = desk.end / FPS + 0.35, FEAT = 3.8, CTA = 5.2, TOTAL = HOOK + UI + DESK + FEAT + CTA
if (process.env.PRINT_LEN) { console.log(TOTAL.toFixed(3)); process.exit() }
const G = fmt === '9x16' ? { cap: 285, phone: 510, pw: 660, cta: 330, feat: 300, row: 96, lap: 690, px: 668, py: 880, ps: 0.52, dlap: 610 } : { cap: 78, phone: 262, pw: 620, cta: 215, feat: 200, row: 92, lap: 432, px: 706, py: 566, ps: 0.5, dlap: 372 }

const captions = [
  ['servers', 'All your servers, one panel'], ['hub', 'Every project in one place'], ['source', 'Pick a GitHub repo'], ['detected', 'Your stack is detected'],
  ['domain', 'Choose a domain'], ['database', 'Add a database'], ['launch', 'Press Deploy'], ['progress', 'Setup and HTTPS, handled'], ['live', 'Your website is live'],
  ['hub2', 'Need a change? Ask AI'], ['working', 'It edits and tests the code'], ['result', 'Check it in live preview']
].map(([m, text]) => ({ t: marks[m] / FPS, text })).concat({ t: UI, text: 'Same panel on desktop' })
const features = ['Deploy from GitHub, ZIP or Vercel', 'PostgreSQL, MySQL and MongoDB', 'Free HTTPS certificates', 'Email on your own domain', 'Team access and roles', 'Claude, ChatGPT and Gemini']
const mark = (s) => `<svg width="${s}" height="${s}" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#3462ee"/><path d="M10.5 14.5 16 9l5.5 5.5M16 9.5V19M9 23.5h14" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`

const html = `<!doctype html><html><head><link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=block" rel="stylesheet"><style>
*{box-sizing:border-box;margin:0}body{width:${W}px;height:${H}px;overflow:hidden;background:#f5f7fc;color:#10172a;font-family:Geist,sans-serif;position:relative}
.abs{position:absolute;left:0;width:100%;will-change:transform,opacity}
#bg{inset:0;height:100%;background:radial-gradient(900px 700px at 50% ${G.phone + 200}px,#a9c0ff,#d6e1ff 48%,rgba(245,247,252,0) 82%)}
#cap{top:${G.cap}px;text-align:center;font-weight:700;font-size:82px;line-height:1.08;letter-spacing:-.035em;padding:0 40px}
#hook{top:${G.cap - (fmt === '9x16' ? 5 : 18)}px;text-align:center;font-weight:700;font-size:104px;line-height:1.02;letter-spacing:-.045em}
#phone{left:${(W - G.pw - 28) / 2}px;top:${G.phone}px;width:${G.pw + 28}px;height:${G.pw * 2 + 28}px;padding:14px;border-radius:78px;background:#141a2b;box-shadow:0 40px 100px rgba(30,52,120,.32)}
#lap{left:30px;width:1020px;top:0}#lap .s{margin:0 40px;padding:14px 14px 18px;background:#141a2b;border-radius:28px 28px 0 0;box-shadow:0 40px 100px rgba(30,52,120,.3)}
#lap img{display:block;width:100%;aspect-ratio:1280/800;border-radius:14px}#lap .k{height:26px;background:#c3ccde;border-radius:4px 4px 26px 26px;position:relative;z-index:1}#lap .k:after{content:'';position:absolute;left:50%;top:0;width:150px;height:11px;margin-left:-75px;background:#9ba8c2;border-radius:0 0 11px 11px}
#phone img{display:block;width:100%;height:100%;border-radius:62px}
#note{bottom:${fmt === '9x16' ? 34 : 0}px;text-align:center;font-size:23px;color:#475069}#note span{background:rgba(255,255,255,.94);padding:6px 18px;border-radius:12px}
#feat{top:${G.feat}px;padding:0 110px}#feat h2{font-size:84px;letter-spacing:-.04em;line-height:1.04;margin-bottom:44px}
.row{height:${G.row}px;display:flex;align-items:center;gap:28px;font-size:45px;font-weight:500;letter-spacing:-.02em;border-top:2px solid #d3dbec}
#cta{top:${G.cta}px;text-align:center}#cta h2{font-size:92px;line-height:1.03;letter-spacing:-.045em;margin:34px 0 50px}
.wa{display:inline-flex;align-items:center;gap:28px;background:#128045;color:#fff;border-radius:36px;padding:30px 52px 30px 42px;text-align:left}
.wa small{display:block;font-size:35px;font-weight:500}.wa b{display:block;font-size:68px;letter-spacing:-.025em;line-height:1.1;white-space:nowrap}
.link{margin:44px auto 0;width:930px;border:3px solid #3462ee;background:#fff;border-radius:30px;padding:26px 0}.link small{display:block;font-size:33px;color:#475069;margin-bottom:4px}.link b{font-size:47px;font-weight:600;letter-spacing:-.02em}
</style></head><body><div class=abs id=bg></div>
<div class=abs id=lap><div class=s><img id=dscr></div><div class=k></div></div>
<div class=abs id=phone><img id=scr></div>
<div class=abs id=hook>Launch websites<br>without the<br>terminal</div><div class=abs id=cap></div>
<div class=abs id=note><span>Demo data. Deployment sped up.</span></div>
<div class=abs id=feat><h2>Everything your<br>site needs</h2>${features.map((f) => `<div class=row><svg width=44 height=44 viewBox="0 0 24 24"><circle cx=12 cy=12 r=12 fill="#3462ee"/><path d="M7 12.4l3.3 3.3L17 9" fill=none stroke=#fff stroke-width=2.4 stroke-linecap=round stroke-linejoin=round /></svg>${f}</div>`).join('')}</div>
<div class=abs id=cta>${mark(150)}<h2>Try AutoDeploy<br>today</h2>
<div class=wa id=wa><svg width=96 height=96 viewBox="0 0 24 24" fill=none stroke=#fff stroke-width=1.8 stroke-linecap=round stroke-linejoin=round><path d="M3 21l1.6-4.8A9 9 0 1 1 8 19.6z"/><path d="M8.5 10.5h7M8.5 14h4.5"/></svg><div><small>WhatsApp for enquiries</small><b>+91 62674 91663</b></div></div>
<div class=link><small>Sign up online</small><b>automate-deployment.yjtechnosoft.com</b></div></div>
<script>
const C=${JSON.stringify(captions)},HOOK=${HOOK},UI=${UI},FEAT=${FEAT},CTA=${CTA},LAST=${marks.end - 1},DESK=${DESK},DLAST=${desk.end - 1},COVER=${desk.hub + 6},G=${JSON.stringify(G)},BX=${(W - G.pw - 28) / 2},PH=${H - G.phone};
const $=(i)=>document.getElementById(i),cl=(x)=>Math.max(0,Math.min(1,x)),out=(x)=>1-(1-cl(x))**3
const set=(e,o,y=0,s=1)=>{e.style.opacity=o;e.style.visibility=o>0?'visible':'hidden';e.style.transform='translateY('+y+'px) scale('+s+')'}
$('phone').style.transformOrigin='0 0'
let cur='',dcur=''
window.render=async(t)=>{
  const u=t-HOOK,d0=u-UI,e=d0-DESK,c=e-FEAT
  // hook: readable from the first frame, phone rises into place at its end
  const lift=out((t-(HOOK-.55))/.6),mix=(a,b)=>a+(b-a)*lift
  set($('hook'),1-cl((t-(HOOK-.65))/.2),-30*cl((t-(HOOK-.65))/.2))
  // phone: in front of the laptop on the cover, then full size; it leaves when the desktop scene starts
  const ph=$('phone'),pg=out(d0/.4)
  ph.style.opacity=1-cl(d0/.3);ph.style.visibility=d0>.3?'hidden':'visible'
  ph.style.transform='translate('+(mix(G.px-BX,0)-pg*260)+'px,'+mix(G.py-G.phone,0)+'px) scale('+mix(G.ps,1)+')'
  if(d0<0)set($('lap'),1-cl((t-(HOOK-.5))/.3),G.lap-60*lift);else set($('lap'),cl(d0/.25)*(1-cl(e/.25)),G.dlap+90*(1-out(d0/.45)))
  let k=-1;for(let i=0;i<C.length;i++)if(u>=C[i].t-.0001)k=i
  if(k>=0&&e<.3){const d=u-C[k].t;if($('cap').textContent!==C[k].text)$('cap').textContent=C[k].text;set($('cap'),cl(d/.16)*(1-cl(e/.25)),26*(1-out(d/.3)))}else set($('cap'),0)
  set($('note'),u>=0?cl(u/.3)*(1-cl(e/.25)):0)
  const fo=1-cl((c+.05)/.25);set($('feat'),cl((e-.2)/.2)*fo,0)
  document.querySelectorAll('.row').forEach((r,i)=>{const k=(e-.45-i*.16)/.4;r.style.opacity=cl(k*1.6);r.style.transform='translateX('+(-50*(1-out(k)))+'px)'})
  set($('cta'),cl((c-.15)/.25),50*(1-out((c-.15)/.5)))
  $('wa').style.transform='scale('+(c>1.2?1+.022*Math.sin((c-1.2)*Math.PI*1.4)**2:1)+')'
  $('bg').style.opacity=(.8+.12*Math.sin(t*.8))*(e>0?1-.45*cl(e/.5):1)
  const f='frames/'+String(Math.max(0,Math.min(LAST,Math.round(u*30)))).padStart(4,'0')+'.jpg'
  if(f!==cur&&d0<.4){cur=f;$('scr').src=f;await $('scr').decode()}
  const g='framesd/'+String(d0<0?COVER:Math.max(0,Math.min(DLAST,Math.round((d0-.15)*30)))).padStart(4,'0')+'.jpg'
  if(g!==dcur&&(t<HOOK+.2||d0>=0)&&e<.4){dcur=g;$('dscr').src=g;await $('dscr').decode()}
}
</script></body></html>`

;(async () => {
  const file = path.join(__dirname, `compose-${fmt}.html`)
  require('fs').writeFileSync(file, html)
  const browser = await chromium.launch({ executablePath: '/root/.cache/ms-playwright/chromium-1140/chrome-linux/chrome', args: ['--no-sandbox', '--disable-gpu'] })
  const page = await browser.newPage({ viewport: { width: W, height: H } })
  page.on('pageerror', (e) => { console.error(e); process.exit(1) })
  await page.goto(`file://${file}`); await page.evaluate(() => document.fonts.ready)
  const snap = async (t) => { await page.evaluate((t) => window.render(t), t); return page.screenshot({ type: 'jpeg', quality: 95 }) }
  if (process.env.STILLS) {
    for (const t of process.env.STILLS.split(',')) require('fs').writeFileSync(`${out}-${t.padStart(5, '0')}.jpg`, await snap(Number(t)))
    return browser.close()
  }
  const ff = spawn(FF, ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', String(FPS), '-i', '-', '-i', 'music.wav', '-map', '0:v', '-map', '1:a', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-profile:v', 'high', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', '-b:a', '192k', '-af', 'loudnorm=I=-16:TP=-1.5', '-ar', '48000', '-shortest', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] })
  const N = Math.round(TOTAL * FPS)
  for (let i = 0; i < N; i++) { const b = await snap(i / FPS); if (!ff.stdin.write(b)) await new Promise((r) => ff.stdin.once('drain', r)) }
  ff.stdin.end(); await new Promise((r) => ff.on('close', (code) => { console.log(fmt, 'ffmpeg exit', code, N, 'frames'); r() }))
  await browser.close()
})()
