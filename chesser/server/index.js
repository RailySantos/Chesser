// CHESSER server: HTTP (guest profiles, leaderboard) + WebSocket (rooms, moves, chat). Server-authoritative:
// every move is validated by the shared rules engine (cooldowns, capture recovery, check, checkmate) using the SERVER clock.
const http=require('http'),crypto=require('crypto'),{WebSocketServer}=require('ws');
const E=require('./engine'),G=require('./glicko'),openStore=require('./store');
const CD=1000,GRACE=60000,MIN_RATED_MOVES=6,PAIR_LIMIT=5,QUEUE_RANGE=250;
const H=s=>crypto.createHash('sha256').update(s).digest('hex'),rid=n=>crypto.randomBytes(n).toString('hex');
const clean=(s,n)=>String(s??'').replace(/[\u0000-\u001f<>&"'`]/g,'').trim().slice(0,n);
const esc=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const AVATARS=['bolt','bullet','beam','comet','meteor','rocket','sonic','spark','flame','speed','flash','storm'];
const ALPHA='ABCDEFGHJKMNPQRSTUVWXYZ23456789';
(async()=>{
const db=await openStore(),rooms=new Map(),byPlayer=new Map(),socks=new Map();let queue=[];
const pub=p=>({id:p.id,name:p.name,avatar:p.avatar,rating:Math.round(p.rating),rd:Math.round(p.rd),provisional:p.rd>110||p.ranked<10,peak:Math.round(p.peak),ranked:p.ranked,games:p.games,wins:p.wins,losses:p.losses,draws:p.draws,captures:p.captures,avgDurMs:p.games?Math.round(p.dur/p.games):0,recent:p.recent||[],created:p.created});
const lite=p=>{const{recent,...r}=pub(p);return r};
const newPlayer=(n,a)=>({id:rid(6),name:clean(n,16)||'Guest'+rid(2),avatar:AVATARS.includes(a)?a:'bolt',...G.INIT,peak:1500,ranked:0,games:0,wins:0,losses:0,draws:0,captures:0,dur:0,recent:[],created:Date.now(),last:Date.now()});
const auth=async(id,s)=>{const h=await db.get('s:'+id);return !!(h&&s&&h===H(String(s)))};
const json=(res,c,o)=>{res.writeHead(c,{'content-type':'application/json','access-control-allow-origin':process.env.CORS_ORIGIN||'*','access-control-allow-headers':'content-type','access-control-allow-methods':'GET,POST,PATCH,OPTIONS'});res.end(JSON.stringify(o))};
const body=req=>new Promise(r=>{let d='';req.on('data',c=>{d+=c;if(d.length>4096)req.destroy()});req.on('end',()=>{try{r(JSON.parse(d||'{}'))}catch{r({})}})});
const server=http.createServer(async(req,res)=>{try{const u=new URL(req.url,'http://x');
 if(req.method==='OPTIONS')return json(res,204,{});
 if(u.pathname==='/health')return json(res,200,{ok:1});
 if(u.pathname==='/api/guest'&&req.method==='POST'){const b=await body(req),p=newPlayer(b.name,b.avatar),secret=rid(16);await db.set('p:'+p.id,p);await db.set('s:'+p.id,H(secret));return json(res,200,{id:p.id,secret,profile:pub(p)})}
 if(u.pathname==='/api/guest'&&req.method==='PATCH'){const b=await body(req);if(!await auth(b.id,b.secret))return json(res,403,{error:'auth'});const p=await db.get('p:'+b.id);if(b.name!==undefined)p.name=clean(b.name,16)||p.name;if(AVATARS.includes(b.avatar))p.avatar=b.avatar;await db.set('p:'+p.id,p);return json(res,200,pub(p))}
 if(u.pathname==='/api/leaderboard'){const all=(await db.list('p:')).filter(p=>p.ranked>0),key=u.searchParams.get('sort')==='peak'?'peak':'rating';
  all.sort((a,b)=>b[key]-a[key]||b.ranked-a.ranked);all.forEach((p,i)=>p.rank=i+1);
  const q=clean(u.searchParams.get('q'),16).toLowerCase(),rows=q?all.filter(p=>p.name.toLowerCase().includes(q)):all;
  const size=Math.min(100,+u.searchParams.get('size')||25),page=Math.max(0,+u.searchParams.get('page')||0),mi=all.findIndex(p=>p.id===u.searchParams.get('me'));
  return json(res,200,{total:rows.length,page,size,sort:key,rows:rows.slice(page*size,page*size+size).map(p=>({rank:p.rank,...lite(p)})),me:mi<0?null:{rank:mi+1,pointsToNextRank:mi?Math.ceil(all[mi-1][key]-all[mi][key]):0}})}
 const m=u.pathname.match(/^\/api\/player\/(\w+)$/);if(m){const p=await db.get('p:'+m[1]);return p?json(res,200,pub(p)):json(res,404,{error:'not found'})}
 json(res,404,{error:'not found'})}catch(e){console.error(e);json(res,500,{error:'server'})}});
const wss=new WebSocketServer({server,path:'/ws',maxPayload:4096});
const out=(ws,o)=>{if(ws&&ws.readyState===1)ws.send(JSON.stringify(o))};
const seatOf=(r,id)=>r.seats.find(s=>s.id===id),other=(r,id)=>r.seats.find(s=>s.id!==id);
const snap=(r,s,last)=>{const S=r.S,now=Date.now(),rec={};for(const k in S.rec)if(S.rec[k]>now)rec[k]=S.rec[k]-now;
 return{t:'state',room:r.code,ranked:r.ranked,you:s?.color,serverNow:now,status:r.status,b:S.b,rights:S.rights,ep:S.ep,cd:S.cd,
  readyIn:{w:Math.max(0,S.ready.w-now),b:Math.max(0,S.ready.b-now)},recIn:rec,cap:S.cap,hist:S.hist,check:S.check,winner:S.winner,why:S.why,elapsed:now-S.t0,last,
  players:Object.fromEntries(r.seats.map(x=>[x.color,{id:x.id,name:x.name,avatar:x.avatar,rating:x.rating,online:!!x.ws}]))}};
const bcast=(r,f)=>r.seats.forEach(s=>out(s.ws,f(s)));
const mkSeat=async(ws)=>{const p=await db.get('p:'+ws.pid);return{id:p.id,ws,name:p.name,avatar:p.avatar,rating:Math.round(p.rating),chat:[]}};
function start(r){const[a,b]=r.seats;const wFirst=r.swap?r.flip:Math.random()<.5;a.color=wFirst?'w':'b';b.color=wFirst?'b':'w';r.S=E.fresh(Date.now(),CD);r.status='play';r.rm=new Set();bcast(r,s=>snap(r,s))}
async function finish(r,winner,why){if(r.status==='over')return;r.status='over';r.S.status='over';r.seats.forEach(s=>clearTimeout(s.timer));
 const S=r.S,dur=Date.now()-S.t0,moves=S.hist.length,by={},ps=await Promise.all(r.seats.map(s=>db.get('p:'+s.id)));r.seats.forEach((s,i)=>by[s.color]={s,p:ps[i]});
 let rated=r.ranked&&moves>=MIN_RATED_MOVES,voidWhy=r.ranked&&!rated?'too few moves':null;
 if(rated){const pk='pair:'+r.seats.map(s=>s.id).sort().join(':'),recent=((await db.get(pk))||[]).filter(t=>Date.now()-t<864e5);if(recent.length>=PAIR_LIMIT){rated=false;voidWhy='pair limit (24h)'}else{recent.push(Date.now());await db.set(pk,recent)}}
 const pre={w:G.prep(by.w.p),b:G.prep(by.b.p)},ratings={};
 for(const c of'wb'){const p=by[c].p,o=c==='w'?'b':'w',sc=winner?(winner===c?1:0):.5;p.games++;if(winner===c)p.wins++;else if(!winner)p.draws++;else p.losses++;p.captures+=S.cap[c].length;p.dur+=dur;
  let delta=0;if(rated){const n=G.update(pre[c],pre[o],sc);delta=Math.round(n.rating)-Math.round(p.rating);p.rating=n.rating;p.rd=n.rd;p.peak=Math.max(p.peak,p.rating);p.ranked++;p.last=Date.now()}
  p.recent=[{opp:by[o].p.name,res:winner?(winner===c?'W':'L'):'D',delta,rated,ranked:r.ranked,why,ts:Date.now(),durMs:dur}].concat(p.recent||[]).slice(0,30);
  ratings[c]={before:Math.round(pre[c].rating),after:Math.round(p.rating),delta,provisional:p.rd>110||p.ranked<10}}
 await Promise.all(['w','b'].map(c=>db.set('p:'+by[c].p.id,by[c].p)));
 await db.set('m:'+Date.now()+r.code,{code:r.code,ranked:r.ranked,rated,voidWhy,winner,why,moves,durMs:dur,w:by.w.p.id,b:by.b.p.id,hist:S.hist});
 bcast(r,s=>({t:'over',winner,why,rated,voidWhy,ratings,stats:{moves,durMs:dur,captures:{w:S.cap.w.length,b:S.cap.b.length}}}));
 bcast(r,s=>snap(r,s));setTimeout(()=>{rooms.delete(r.code);r.seats.forEach(s=>{if(byPlayer.get(s.id)===r.code)byPlayer.delete(s.id)})},300000)}
const roomOf=id=>rooms.get(byPlayer.get(id));
async function handle(ws,m){
 if(m.t==='hello'){if(!await auth(m.id,m.secret))return out(ws,{t:'error',error:'auth'});ws.pid=m.id;const old=socks.get(m.id);if(old&&old!==ws){old.pid=null;old.close()}socks.set(m.id,ws);
  out(ws,{t:'hello',you:pub(await db.get('p:'+m.id))});const r=roomOf(m.id);if(r){const s=seatOf(r,m.id);s.ws=ws;clearTimeout(s.timer);if(r.S)out(ws,snap(r,s));const o=other(r,m.id);if(o)out(o.ws,{t:'opp',online:true})}return}
 if(!ws.pid)return;const id=ws.pid,r=roomOf(id),seat=r&&seatOf(r,id);
 if(m.t==='create'||m.t==='queue'){if(r&&r.status!=='over')return out(ws,{t:'error',error:'already in a room'});
  if(m.t==='queue'){const p=await db.get('p:'+id);queue=queue.filter(q=>q.id!==id&&q.ws.readyState===1);const q=queue.find(q=>Math.abs(q.rating-p.rating)<=QUEUE_RANGE);
   if(!q){queue.push({id,ws,rating:p.rating});return out(ws,{t:'queued'})}queue=queue.filter(x=>x!==q);m={t:'create',ranked:true,pair:q}}
  let code;do code=Array.from({length:5},()=>ALPHA[crypto.randomInt(ALPHA.length)]).join('');while(rooms.has(code));
  const room={code,ranked:!!m.ranked,seats:[await mkSeat(ws)],status:'wait',chat:[],rm:new Set()};rooms.set(code,room);byPlayer.set(id,code);out(ws,{t:'room',code,ranked:room.ranked});
  if(m.pair){room.seats.push(await mkSeat(m.pair.ws));byPlayer.set(m.pair.id,code);start(room)}return}
 if(m.t==='cancel'){queue=queue.filter(q=>q.id!==id);if(r&&r.status==='wait'){rooms.delete(r.code);byPlayer.delete(id)}return}
 if(m.t==='join'){const room=rooms.get(clean(m.code,5).toUpperCase());if(r&&r.status!=='over')return out(ws,{t:'error',error:'already in a room'});
  if(!room||room.status!=='wait'||room.seats[0].id===id)return out(ws,{t:'error',error:'room unavailable'});room.seats.push(await mkSeat(ws));byPlayer.set(id,room.code);start(room);return}
 if(!r||!seat)return;
 if(m.t==='move'){if(r.status!=='play')return;const f=m.from|0,t=m.to|0;if(f<0||f>63||t<0||t>63)return;const res=E.tryMove(r.S,seat.color,f,t,Date.now());
  if(!res.ok)return out(ws,{t:'reject',why:res.why,left:res.left});bcast(r,s=>snap(r,s,{c:seat.color,from:f,to:t}));if(r.S.status==='over')finish(r,r.S.winner,r.S.why);return}
 if(m.t==='chat'){const now=Date.now();seat.chat=seat.chat.filter(x=>now-x<10000);const text=esc(clean(m.text,200));if(!text||seat.chat.length>=6||now-(seat.chat[seat.chat.length-1]||0)<700)return out(ws,{t:'error',error:'slow down'});
  seat.chat.push(now);const msg={t:'chat',from:seat.name,avatar:seat.avatar,id,text,ts:now};r.chat=[...r.chat.slice(-99),msg];bcast(r,()=>msg);return}
 if(m.t==='report'){await db.set('r:'+Date.now()+rid(2),{by:id,room:r.code,reason:clean(m.reason,200)});return out(ws,{t:'reported'})}
 if(m.t==='resign'&&r.status==='play')return finish(r,seat.color==='w'?'b':'w','resign');
 if(m.t==='rematch'&&r.status==='over'){r.rm.add(id);if(r.rm.size===2){r.swap=1;r.flip=r.seats[0].color==='b';r.ranked=r.ranked;r.S=null;start(r)}else out(other(r,id)?.ws,{t:'rematch-offer'})}}
wss.on('connection',ws=>{ws.rate=[];ws.on('message',async raw=>{let m;try{m=JSON.parse(raw)}catch{return}const now=Date.now();ws.rate=ws.rate.filter(t=>now-t<1000);if(ws.rate.length>=30)return;ws.rate.push(now);try{await handle(ws,m)}catch(e){console.error(e)}});
 ws.on('close',()=>{queue=queue.filter(q=>q.ws!==ws);const id=ws.pid;if(!id||socks.get(id)!==ws)return;socks.delete(id);const r=roomOf(id);if(!r)return;const s=seatOf(r,id);s.ws=null;
  if(r.status==='wait'){rooms.delete(r.code);byPlayer.delete(id)}else if(r.status==='play'){out(other(r,id)?.ws,{t:'opp',online:false,graceMs:GRACE});s.timer=setTimeout(()=>finish(r,s.color==='w'?'b':'w','abandoned'),GRACE)}})});
const port=process.env.PORT||3001;server.listen(port,()=>console.log('CHESSER server listening on '+port));
})();
