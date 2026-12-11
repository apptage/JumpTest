/* Shared by role-homes.html and app-pages.html: helpers, app shell, tooltip. */
const fmt = n => n==null ? '<span class="dash">—</span>' : n.toLocaleString('en-US');
const DASH = '<span class="dash" data-tip="Not in the staging extract">—</span>';
const esc = s => String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');

/* ---------- small shared pieces ---------- */
const GLYPH = {risk:'▲',warn:'!',good:'✓',neutral:'○'};
const st = (k,word) => `<span class="st st-${k}"><i aria-hidden="true">${GLYPH[k]}</i>${word}</span>`;
const pill = (k,word) => `<span class="pill pill-${k}"><i aria-hidden="true">${GLYPH[k]}</i>${word}</span>`;
const lk = (text,opens,cls='') => `<a href="#" class="lk ${cls}" data-tip="${esc(opens)}">${text}</a>`;
const btn = (text,opens,cls='') => `<a href="#" class="btn ${cls}" data-tip="${esc(opens)}">${text}</a>`;
const c = h => `<span class="c">${h}</span>`;
const ICON = {
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  layers:'<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
  folder:'<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
  tree:'<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 8v4M6 16v-4h12v4"/>',
  pkg:'<path d="m12 3 8 4.5v9L12 21l-8-4.500v-9L12 3Z"/><path d="m4 7.500 8 4.500 8-4.500M12 12v9"/>',
  bug:'<rect x="8" y="7" width="8" height="12" rx="4"/><path d="M12 7V4M4 13h4M16 13h4M5 7l3 2M19 7l-3 2M5 19l3-2M19 19l-3-2"/>',
  chart:'<path d="M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-3"/>',
  users:'<circle cx="9" cy="8" r="3.500"/><path d="M2.500 20a6.500 6.500 0 0 1 13 0M16 4.800a3.500 3.500 0 0 1 0 6.400M18 14.500a6 6 0 0 1 3.500 5.500"/>',
  tag:'<path d="M3 12V4h8l10 10-8 8L3 12Z"/><circle cx="7.500" cy="8.500" r="1.200"/>',
  cog:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.900 4.900 7 7M17 17l2.100 2.100M4.900 19.100 7 17M17 7l2.100-2.100"/>',
  panel:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  search:'<circle cx="11" cy="11" r="6.500"/><path d="m16 16 4.500 4.500"/>',
  bell:'<path d="M6 16V11a6 6 0 0 1 12 0v5l1.500 2h-15L6 16ZM10 20a2 2 0 0 0 4 0"/>',
  moon:'<path d="M21 12.800A9 9 0 1 1 11.200 3a7 7 0 0 0 9.800 9.800Z"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
};
const ico = (k,s=18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

/* ---------- app shell ---------- */
const NAV = [['Main',[['home','Home','grid'],['myteam','My team','layers']]],['Work',[['projects','Projects','folder'],['wbs','WBS','tree']]],['Delivery',[['builds','Builds','pkg'],['bugs','Bugs','bug']]],['Insights',[['insights','Insights','chart']]],['Admin setup',[['people','People','users'],['teams','Teams & leads','layers'],['brands','Brands','tag']]],['Account',[['settings','Settings','cog']]]];
function Shell(r,inner,extra=''){
  const nav=NAV.map(([sec,items])=>{
    const vis=items.filter(i=>r.nav.includes(i[0])); if(!vis.length) return '';
    return `<div class="nav-section">${sec}</div>${vis.map(i=>`<a href="#" class="nav-item" ${i[0]===(r.current||'home')?'aria-current="page"':''}>${ico(i[2],19)}<span>${i[1]}</span></a>`).join('')}`;
  }).join('');
  return `<nav class="nav" aria-label="Primary"><div class="nav-brand"><span class="nav-logo">M</span>Miaro Verify</div>${nav}</nav>
  <div class="main">
    <div class="topbar"><button class="icon-btn" aria-label="Collapse sidebar">${ico('panel',16)}</button>
      <div class="crumb"><span>${(r.crumb||["Main","Home"])[0]}</span><span>›</span><b>${(r.crumb||["Main","Home"])[1]}</b></div>
      <div class="search">${ico('search',15)}<span>Search builds, bugs and projects</span></div>
      <a href="#" class="btn btn-primary" style="height:32px">${ico('plus',15)} New</a>
      <button class="icon-btn" aria-label="Notifications">${ico('bell',16)}</button>
      <button class="icon-btn" aria-label="Theme">${ico('moon',16)}</button>
      <span class="avatar" title="${r.who}">${r.initials}</span></div>
    <main class="content">${inner}</main>
  </div>
  ${extra}<div class="fold" aria-hidden="true"><span>900px fold</span></div>`;
}

/* tooltip: how it's counted + where it opens */
const tip=document.createElement('div');tip.id='tip';tip.setAttribute('role','tooltip');document.body.appendChild(tip);
function showTip(el){
  tip.innerHTML=el.dataset.tip.split('|').map(s=>`<div>${esc(s)}</div>`).join('');
  const b=el.getBoundingClientRect(); tip.classList.add('on');
  const tw=tip.offsetWidth, th=tip.offsetHeight;
  let x=Math.max(8,Math.min(innerWidth-tw-8,b.left+b.width/2-tw/2)), y=b.bottom+8;
  if(y+th>innerHeight-8) y=b.top-th-8;
  tip.style.left=x+'px'; tip.style.top=y+'px';
}
document.addEventListener('mouseover',e=>{const el=e.target.closest('[data-tip]'); el?showTip(el):tip.classList.remove('on');});
document.addEventListener('focusin',e=>{const el=e.target.closest('[data-tip]'); if(el) showTip(el);});
document.addEventListener('focusout',()=>tip.classList.remove('on'));
addEventListener('scroll',()=>tip.classList.remove('on'),true);

/* frame width + zoom-to-fit (mockup only) */
function fitFrame(width){
  const wrap=document.getElementById('wrap'), avail=document.querySelector('.stage').clientWidth-32;
  const z=Math.min(1,avail/width);
  wrap.style.width=width+'px'; wrap.style.zoom=z;
  document.getElementById('mc-note').textContent=`Frame ${width}px`+(z<1?` · shown at ${Math.round(z*100)}% to fit this window`:'')+' · staging data, 11 Dec 2026';
}
function mkSwitch(id,key,opts,S){document.getElementById(id).innerHTML=opts.map(([v,l])=>`<button aria-pressed="${S[key]===v}" data-k="${key}" data-v="${v}">${l}</button>`).join('');}
