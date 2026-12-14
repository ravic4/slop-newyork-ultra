// Flight planning, hangar and session history. All progress stays in this browser.
import { AIRCRAFT } from './flight.js';
import { LOCATIONS, MISSIONS } from './missions.js';
import { fleet } from './hangar.js';
import { icon, drawIcons } from './icons.js';
import { IMAGERY, ELEVATION } from './globe.js';
import { fromECEF } from './geo.js';

export const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2,'0');
const clock = hour => pad(Math.floor(hour)%24)+":"+pad(Math.round(hour%1*60));
const weather = { clear:'Clear skies', scattered:'Scattered clouds', overcast:'Overcast' };
const aircraft = Object.keys(fleet);
const hours = s => pad(Math.floor(s/3600))+':'+pad(Math.floor(s/60)%60)+':'+pad(Math.floor(s)%60);
const nameOf = p => ({alps:'Swiss Alps',everest:'Mount Everest',space:'Edge of space',edwards:'Edwards',kitty:'Kitty Hawk'}[p.id] || p.name);
const coord = p => Math.abs(p.lat).toFixed(2)+'°'+(p.lat<0?'S':'N')+' '+Math.abs(p.lon).toFixed(2)+'°'+(p.lon<0?'W':'E');
const choose = (v, selected) => v===selected?' selected':'';
const escapeText = text => String(text).replace(/[&<>"']/g, c=>'&#'+c.charCodeAt(0)+';');
const stored = key => {
  try { return JSON.parse(localStorage.getItem('slopFlight.'+key)); } catch { return null; }
};
const save = (key,value) => {
  try { localStorage.setItem('slopFlight.'+key,JSON.stringify(value)); } catch { /* Private browsing */ }
};
const map = new Image();
map.src = new URL('../assets/earth.jpg',import.meta.url).href;

export class Deck {
  constructor(hangar, game) {
    drawIcons();
    this.game = game;
    this.hangar = hangar;
    this.sheet = $('sheet');
    this.location = LOCATIONS.find(l=>l.id==='alps');
    this.hour = 7.5;
    this.weather = 'scattered';
    this.index = 0;
    const log = stored('log');
    this.log = Array.isArray(log) ? log.filter(r=>r && Object.hasOwn(fleet,r.ac) && Number.isFinite(r.seconds)).slice(0,80) : [];
    this.prefs = { quality:'auto', sound:true, invert:false, stats:false, ...stored('prefs') };
    this.refreshSettings();
    this.update();
    $('launch').disabled = false;
    $('loading').hidden = true;
    $('prev').onclick = () => this.cycle(-1);
    $('next').onclick = () => this.cycle(1);
    $('place').onclick = () => this.locationSheet();
    $('time').onclick = () => this.timeSheet();
    $('weather').onclick = () => this.weatherSheet();
    $('free').onclick = () => this.locationSheet();
    $('missions').onclick = () => this.missions();
    $('logbook').onclick = () => this.history();
    $('controls').onclick = () => this.controls();
    $('settings').onclick = () => this.settings();
    $('inspect').onclick = () => this.inspect(true);
    $('exitInspect').onclick = () => this.inspect(false);
    $('showGear').onclick = () => {
      hangar.gear=!hangar.gear;
      $('showGear').textContent=hangar.gear?'Raise gear':'Lower gear';
    };
    $('launch').onclick = () => this.fly(MISSIONS[0]);
    $('menuBtn').onclick = () => this.pause();
    $('camera').onclick = game.camera;
    $('toggleHud').onclick = game.instruments;
    $('mapBtn').onclick = () => this.mapSheet();
    $('sound').onclick = () => {
      this.prefs.sound = !this.prefs.sound;
      this.refreshSettings();
    };
    $('fullscreen').hidden=!document.fullscreenEnabled;
    $('fullscreen').onclick = async () => {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen().catch(()=>{ $('fullscreen').hidden=true; });
    };
    $('close').onclick = () => this.close();
    this.sheet.oncancel = e => { e.preventDefault(); this.close(); };
    this.sheet.onclick = e => {
      if(e.target!==this.sheet) return;
      const b=this.sheet.getBoundingClientRect();
      if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom) this.close();
    };
    addEventListener('keydown', e => {
      if(this.sheet.open || !hangar.active || e.altKey||e.metaKey||e.ctrlKey) return;
      if(e.code==='Escape' && hangar.inspection) this.inspect(false);
      if(hangar.inspection) return;
      if(e.code==='ArrowLeft'||e.code==='ArrowRight') {
        this.cycle(e.code==='ArrowLeft'?-1:1);
        e.preventDefault();
      }
      if(e.code==='Enter' && e.target===document.body && !e.repeat) {
        e.preventDefault(); e.stopImmediatePropagation(); this.fly(MISSIONS[0]);
      }
    });
  }

  refreshSettings() {
    $('sound').innerHTML=icon(this.prefs.sound?'volume':'muted');
    $('sound').setAttribute('aria-label',this.prefs.sound?'Mute sound':'Enable sound');
    save('prefs',this.prefs);
    this.game.apply(this.prefs);
  }

  update() {
    const id = this.id = aircraft[this.index], a = AIRCRAFT[id];
    if(this.hangar.id!==id) this.hangar.select(id);
    $('category').textContent = fleet[id][0];
    $('planeName').textContent = a.name;
    $('planeName').classList.toggle('long',a.name.length>8);
    $('role').textContent = fleet[id][1];
    $('count').innerHTML = pad(this.index+1)+' <span>/ '+pad(aircraft.length)+'</span>';
    $('specs').innerHTML = '<div><small>Design speed</small><strong>Mach '+a.designMach+'</strong></div>'
      +'<div><small>Mass</small><strong>'+a.mass.toLocaleString('en-US')+' <em>kg</em></strong></div>';
    $('locationName').textContent=nameOf(this.location);
    $('hour').textContent=clock(this.hour);
    $('skyName').textContent=weather[this.weather];
  }

  cycle(d) { this.index=(this.index+d+aircraft.length)%aircraft.length; this.update(); }
  inspect(on) {
    this.hangar.reset();
    this.hangar.inspection=on;this.hangar.drawn=0;
    $('menu').classList.toggle('inspecting',on);
    $('inspectUI').hidden=!on;
    $('showGear').textContent='Lower gear';
  }

  open(title, html, wide=false) {
    $('sheetTitle').textContent=title;
    $('contents').innerHTML=html;
    this.sheet.classList.toggle('wide',wide);
    if(!this.sheet.open) this.sheet.showModal();
    this.sheet.scrollTop=0;
  }

  close() {
    if(this.final) { this.leave(); return; }
    if(this.submenu) {this.submenu=false;this.pause();return;}
    this.sheet.close();
    if(!this.hangar.active) this.game.resume();
    document.activeElement?.blur();
  }

  leave() {
    this.final=false;
    this.sheet.close();
    this.game.home();
    this.hangar.active=true;this.hangar.drawn=0;
    this.hangar.select(this.id);
    $('menu').hidden=false;
    $('flightUI').hidden=$('hud').hidden=true;
    this.update();
    document.activeElement?.blur();
  }

  fly(m) {
    this.final=false;
    this.sheet.close();
    const utc = (this.hour - this.location.lon/15 + 24)%24;
    this.hangar.active=false;
    this.game.launch(m,{ aircraft:this.id,location:this.location,carrierStart:!!this.location.deck,
      utc:m.free?utc:({alpine:7,harbor:16,canyonRun:15,glide:17,shuttle:16,intercept:14,quals:15,fleet:16}[m.id]??17),weather:this.weather });
  }

  drawMap(p, selectable, wp=null) {
    const c = $('atlasMap'), g = c.getContext('2d');
    const x=lon=>(lon+180)*4, y=lat=>(90-lat)*4;
    const dot=(l,r,col)=>{
      g.beginPath();g.arc(x(l.lon),y(l.lat),r,0,Math.PI*2);
      g.fillStyle=col;g.fill();g.lineWidth=2;g.strokeStyle='#00182b';g.stroke();
    };
    function paint(){
      g.fillStyle='#08233a';g.fillRect(0,0,c.width,c.height);
      if(map.naturalWidth)g.drawImage(map,0,0,c.width,c.height);
      g.fillStyle='#11264440';g.fillRect(0,0,c.width,c.height);
      g.strokeStyle='#d7edff33';g.lineWidth=1;
      for(let i=0;i<=1440;i+=120){g.beginPath();g.moveTo(i,0);g.lineTo(i,720);g.moveTo(0,i);g.lineTo(1440,i);g.stroke();}
      if(selectable) for(const l of LOCATIONS)dot(l,6,'#fff');
      if(wp)dot(wp,10,'#77eeff');
      dot(p,12,'#ff723e');
      g.strokeStyle='#fff';g.beginPath();g.arc(x(p.lon),y(p.lat),20,0,Math.PI*2);g.stroke();
      if(!selectable) {
        g.save();g.translate(x(p.lon),y(p.lat));g.rotate(p.heading*Math.PI/180);
        g.fillStyle='#fff';g.beginPath();g.moveTo(0,-39);g.lineTo(-9,-22);g.lineTo(9,-22);g.fill();g.restore();
      }
    }
    paint();
    if(!map.complete) map.addEventListener('load',paint,{once:true});
    return paint;
  }

  locationSheet() {
    let p={...this.location};
    this.open('Choose departure',`
      <canvas id="atlasMap" width="1440" height="720" aria-label="World map. Select a point or use the coordinates below."></canvas>
      <p>Select a point on Earth, enter coordinates or choose a starting location.</p>
      <div class="row actionsRow"><label>Latitude <input id="lat" type="number" step=".01" min="-85" max="85"></label>
      <label>Longitude <input id="lon" type="number" step=".01" min="-180" max="180"></label>
      <span class="mono" id="startAlt"></span></div>
      <div class="grid">${LOCATIONS.map(l=>`<button class="choice" data-place="${l.id}">${nameOf(l)}</button>`).join('')}</div>
      <button class="cta" id="confirmPlace">Set departure ${icon('check')}</button>`,true);
    const redraw=this.drawMap(p,true);
    const update = () => {
      $('lat').value=+p.lat.toFixed(4); $('lon').value=+p.lon.toFixed(4);
      $('startAlt').textContent=p.deck?'Deck start':p.alt.toLocaleString('en-US')+' m MSL';
      document.querySelectorAll('[data-place]').forEach(el=>el.classList.toggle('selected',p.id===el.dataset.place));
      redraw();
    };
    const custom=(lat,lon) => {
      Object.assign(p,{id:'custom',name:coord({lat,lon}),lat,lon,hdg:15,alt:Math.min(10500,Math.max(4400,2000+this.game.height(lat,lon))),deck:false});
      update();
    };
    $('atlasMap').onclick = e => {
      const b=e.target.getBoundingClientRect();
      const lat=Math.min(85,Math.max(-85,90-180*(e.clientY-b.top)/b.height));
      const lon=(e.clientX-b.left)*360/b.width-180;
      const match=LOCATIONS.find(l=>Math.hypot(l.lat-lat,l.lon-lon)<3);
      if(match) { Object.assign(p,{deck:false},match);update(); } else custom(lat,lon);
    };
    $('lat').onchange=$('lon').onchange=()=>custom(Math.min(85,Math.max(-85,+$('lat').value)),Math.min(180,Math.max(-180,+$('lon').value)));
    document.querySelectorAll('[data-place]').forEach(el=>el.onclick=()=>{
      Object.assign(p,{deck:false},LOCATIONS.find(l=>l.id===el.dataset.place));update();
    });
    $('confirmPlace').onclick=()=>{this.location=p;this.update();this.close();};
    update();
  }

  timeSheet() {
    this.open('Local solar time',`<div class="summary"><span>${nameOf(this.location)}</span><b id="timeReadout"></b></div>
      <input type="range" min="0" max="95" value="${this.hour*4}" id="clock" aria-label="Local time in quarter hours">
      <div class="row"><small>00:00</small><small>12:00</small><small>23:45</small></div>
      <div class="actionsRow">${['Dawn','Noon','Dusk','Night'].map((name,i)=>`<button class="tool" data-hour="${[6,12,18,22][i]}">${name}</button>`).join('')}</div>
      <button class="cta" id="confirmTime">Set time ${icon('check')}</button>`);
    const read = () => $('timeReadout').textContent=clock(+$('clock').value/4);
    $('clock').oninput=read; read();
    document.querySelectorAll('[data-hour]').forEach(b=>b.onclick=()=>{$('clock').value=b.dataset.hour*4;read();});
    $('confirmTime').onclick=()=>{this.hour=+$('clock').value/4;this.update();this.close();};
  }

  weatherSheet() {
    this.open('Weather',`<div class="stack">${Object.entries(weather).map(([k,label])=>
      `<button class="${choose(k,this.weather)}" data-sky="${k}">${label}${k===this.weather?icon('check'):icon('right')}</button>`).join('')}</div>`);
    document.querySelectorAll('[data-sky]').forEach(el=>el.onclick=()=>{this.weather=el.dataset.sky;this.update();this.close();});
  }

  missions() {
    const list=MISSIONS.filter(m=>!m.free);
    this.open('Missions',`<div class="grid" id="missionList">${list.map((m,i)=>
      `<button class="choice" data-mission="${m.id}"><small>${pad(i+1)} / ${AIRCRAFT[m.aircraft].name} ${this.log.some(row=>row.id===m.id && row.win)?'✓':''}</small><b>${m.title}</b></button>`).join('')}</div>
      <div class="missionBar"><div id="brief"></div><button class="cta" id="startMission">Fly mission ${icon('arrow')}</button></div>`,true);
    const select=m=>{
      document.querySelectorAll('[data-mission]').forEach(el=>el.classList.toggle('selected',el.dataset.mission===m.id));
      $('brief').innerHTML=`<p>${m.brief}</p>`;
      $('startMission').onclick=()=>this.fly(m);
    };
    document.querySelectorAll('[data-mission]').forEach(el=>el.onclick=()=>select(list.find(m=>m.id===el.dataset.mission)));
    select(list[0]);
  }

  settings() {
    this.open('Settings',`
      <label class="row">Rendering<select id="quality">${Object.entries({auto:'Adaptive',eco:'Performance',high:'High',ultra:'Ultra'}).map(([v,k])=>`<option value="${v}"${choose(v,this.prefs.quality)}>${k}</option>`).join('')}</select></label>
      ${Object.entries({sound:'Engine and environment audio',invert:'Invert pitch controls',stats:'Show frame rate and tile status'}).map(([key,v])=>`<label class="row">${v}<input type="checkbox" data-setting="${key}" ${this.prefs[key]?'checked':''}></label>`).join('')}
      <h3>Scenery &amp; credits</h3>
      <p>Streaming scenery uses ${IMAGERY.credit}. ${ELEVATION.credit}. When offline, a low-resolution world map and NOAA ETOPO1 terrain with procedural detail take over.</p>
      <p>Manhattan buildings from NYC Open Data. Shuttle and X-57 models from NASA 3D Resources. NASA does not endorse this game. Based on Slop New York by Mr.doob.</p>
      <p><a href="../" id="returnCity">Back to the city</a></p>`);
    if(location.protocol==='file:'||window.__portable) $('returnCity').href='https://ravic4.github.io/slop-newyork-ultra/';
    $('quality').onchange=e=>{this.prefs.quality=e.target.value;this.refreshSettings();};
    document.querySelectorAll('[data-setting]').forEach(el=>el.onchange=()=>{this.prefs[el.dataset.setting]=el.checked;this.refreshSettings();});
  }

  controls() {
    const rows = [
      ['Pitch down / up','W · S'],['Roll left / right','A · D'],['Rudder left / right','Q · E'],
      ['Throttle up / down','Shift · Ctrl  or  + · −'],['Gear / flaps / brakes','G · K · Z'],['Hook / launch','H · L'],
      ['Chase / cockpit / orbit','C'],['Look around / zoom','Drag · Scroll'],['Instruments / map','I · Tab'],
      ['Advance hour / time warp','N · T'],['Pause / resume','P · Esc'],['Restart after flight','Enter']
    ];
    this.open('Flight controls',rows.map(([name,key])=>`<div class="row"><span>${name}</span><kbd>${key}</kbd></div>`).join('')+
      '<h3>Gamepad &amp; touch</h3><p>Use the left stick for pitch and roll, triggers for throttle and bumpers for rudder. On touchscreens, drag the left stick and hold + or − to change power.</p>');
  }

  record(row) {
    this.log.unshift(row);this.log.length=Math.min(80,this.log.length);
    save('log',this.log);
  }

  history() {
    const secs=this.log.reduce((n,r)=>n+r.seconds,0);
    const wins=new Set(this.log.filter(r=>r.win).map(r=>r.id));
    this.open('Pilot logbook',`<div class="summary">
      <span>${this.log.length}<small>Flights</small></span><span>${hours(secs)}<small>Flight time</small></span><span>${wins.size} / ${MISSIONS.length-1}<small>Missions won</small></span>
      </div>`+(this.log.length?this.log.map(r=>`<div class="row"><span>${escapeText(r.name)}<small>${AIRCRAFT[r.ac].name} · ${escapeText(r.status)}</small></span><span class="mono">${hours(r.seconds)}</span></div>`).join(''):
      '<p>Your completed flights and mission results will appear here. Return to the hangar to log a free flight.</p>'));
  }

  mapSheet() {
    const a=this.game.pause();
    if(!a)return;
    const p=fromECEF(a.pos);
    this.open('Navigation map',`<canvas id="atlasMap" style="cursor:default" width="1440" height="720"></canvas>
      <div class="summary"><span>${coord(p)}<small>Position</small></span><span>${pad(Math.round(a.info.heading)%360)}°<small>Heading</small></span>
      <span>${Math.round(p.h)} m<small>Altitude</small></span></div><p>Orange marks your aircraft. A cyan marker indicates the next waypoint when available. Flight paused.</p>`,true);
    this.drawMap({...p,heading:a.info.heading},false,this.game.waypoint());
  }

  pause() {
    const player=this.game.pause();
    if(!player) return;
    this.open('Flight paused',`<div class="summary"><span>${player.spec.name}<small>${coord(player.info)}</small></span>${icon('pause')}</div>
      <div class="stack"><button id="resume">Resume flight ${icon('right')}</button><button id="restart">Restart flight</button>
      <button id="help">Controls</button><button id="preferences">Settings</button><button id="exit">Return to hangar</button></div>`);
    $('resume').onclick=()=>this.close();
    $('restart').onclick=()=>this.restart();
    $('exit').onclick=()=>this.leave();
    $('help').onclick=()=>{this.submenu=true;this.controls();};
    $('preferences').onclick=()=>{this.submenu=true;this.settings();};
  }

  restart() { this.final=false;this.sheet.close();this.game.restart(); }
  end(row,reason) {
    this.final=true;
    this.open(row.win?'Mission complete':row.status,`<p>${reason}</p><h3>${row.name}</h3>
      <div class="summary"><span>${hours(row.seconds)}<small>Time</small></span>
      <span>${row.km.toFixed(1)} km<small>Distance</small></span><span>${Math.round(row.peak)} m<small>Peak altitude</small></span></div>
      <button class="cta" id="again">Fly again ${icon('arrow')}</button>
      <button class="tool" id="exit" style="width:100%;margin-top:10px">Return to hangar</button>`);
    $('again').onclick=()=>this.restart();
    $('exit').onclick=()=>this.leave();
    $('again').focus();
  }
}
