// GENERATED from web/index.html by scripts/sync-engine.js - do not edit.

const F='abcdefgh',NM={K:'King',Q:'Queen',R:'Rook',B:'Bishop',N:'Knight',P:'Pawn'},GL={K:'♚',Q:'♛',R:'♜',B:'♝',N:'♞',P:'♟'};
const sqn=i=>F[i&7]+(8-(i>>3));
function fresh(now,cd){const b=Array(64).fill(null),bk='RNBQKBNR';for(let c=0;c<8;c++){b[c]='b'+bk[c];b[8+c]='bP';b[48+c]='wP';b[56+c]='w'+bk[c]}
 return{b,rights:{wK:1,wQ:1,bK:1,bQ:1},ep:null,ready:{w:0,b:0},cd,rec:{},rcd:1500,cap:{w:[],b:[]},hist:[],status:'play',winner:null,check:{w:false,b:false},sel:{w:null,b:null},selAt:{w:0,b:0},last:[],t0:now}}
function attacked(S,sq,by){if(sq<0)return false;for(let i=0;i<64;i++){const p=S.b[i];if(p&&p[0]===by&&pseudo(S,i,1).some(m=>m.to===sq))return true}return false}
function pseudo(S,i,atk){const b=S.b,p=b[i];if(!p)return[];const c=p[0],t=p[1],o=c==='w'?'b':'w',r=i>>3,f=i&7,out=[];
 const add=(rr,ff)=>{if(rr<0||rr>7||ff<0||ff>7)return false;const j=rr*8+ff,q=b[j];if(q&&q[0]===c)return false;out.push({to:j});return !q};
 if(t==='P'){const d=c==='w'?-1:1;for(const df of[-1,1]){const rr=r+d,ff=f+df;if(rr<0||rr>7||ff<0||ff>7)continue;const j=rr*8+ff,q=b[j];
   if(atk){out.push({to:j});continue}
   if(q&&q[0]!==c)out.push({to:j,cap:j});else if(!q&&S.ep&&S.ep.to===j&&S.ep.c!==c)out.push({to:j,cap:S.ep.pawn})}
  if(!atk&&r+d>=0&&r+d<8){const j=(r+d)*8+f;if(!b[j]){out.push({to:j});if(r===(c==='w'?6:1)&&!b[j+d*8])out.push({to:j+d*8,dbl:1})}}return out}
 if(t==='N'){for(const[x,y]of[[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]])add(r+x,f+y);return out}
 if(t==='K'){for(let x=-1;x<2;x++)for(let y=-1;y<2;y++)if(x||y)add(r+x,f+y);
  const h=c==='w'?60:4;if(!atk&&i===h&&!attacked(S,h,o)){
   if(S.rights[c+'K']&&!b[h+1]&&!b[h+2]&&b[h+3]===c+'R'&&!attacked(S,h+1,o)&&!attacked(S,h+2,o))out.push({to:h+2,castle:'K'});
   if(S.rights[c+'Q']&&!b[h-1]&&!b[h-2]&&!b[h-3]&&b[h-4]===c+'R'&&!attacked(S,h-1,o)&&!attacked(S,h-2,o))out.push({to:h-2,castle:'Q'})}return out}
 const dirs=[];if(t!=='B')dirs.push([1,0],[-1,0],[0,1],[0,-1]);if(t!=='R')dirs.push([1,1],[1,-1],[-1,1],[-1,-1]);
 for(const[x,y]of dirs)for(let k=1;k<8&&add(r+x*k,f+y*k);k++);return out}
function apply(S,i,m){const b=S.b,p=b[i],c=p[0],cs=m.cap!==undefined?m.cap:m.to,cp=b[cs];b[cs]=null;b[m.to]=p;b[i]=null;
 if(m.castle==='K'){b[m.to-1]=b[m.to+1];b[m.to+1]=null}else if(m.castle==='Q'){b[m.to+1]=b[m.to-2];b[m.to-2]=null}
 if(p[1]==='K'){S.rights[c+'K']=S.rights[c+'Q']=0}
 const rk={63:'wK',56:'wQ',7:'bK',0:'bQ'};delete S.rights[rk[i]];delete S.rights[rk[m.to]];S.rights.wK=+!!S.rights.wK;
 if(p[1]==='P'&&(m.to<8||m.to>55)){b[m.to]=c+'Q';m.promo=1}
 S.ep=m.dbl?{to:(i+m.to)/2,pawn:m.to,c}:null;return cp}
function legal(S,i){const p=S.b[i];if(!p)return[];const c=p[0],o=c==='w'?'b':'w';
 return pseudo(S,i).filter(m=>{const tg=S.b[m.cap!==undefined?m.cap:m.to];if(tg&&tg[1]==='K')return false;
  const T={b:S.b.slice(),rights:{...S.rights},ep:S.ep};apply(T,i,{...m});return !attacked(T,T.b.indexOf(c+'K'),o)})}
function tryMove(S,c,from,to,now){if(S.status!=='play')return{ok:0,why:'over'};const p=S.b[from];if(!p||p[0]!==c)return{ok:0,why:'piece'};
 if(now<S.ready[c])return{ok:0,why:'cooldown',left:S.ready[c]-now};
 if((S.rec[from]||0)>now)return{ok:0,why:'recovering',left:S.rec[from]-now};
 const m0=legal(S,from).find(m=>m.to===to);if(!m0)return{ok:0,why:'illegal'};const m={...m0},cp=apply(S,from,m);
 S.ready[c]=now+S.cd;delete S.rec[from];if(cp)S.rec[to]=now+S.rcd;S.hist.push({c,t:p[1],from:sqn(from),to:sqn(to),at:now-S.t0,cap:cp&&cp[1],promo:m.promo,castle:m.castle});S.last=[from,to];
 if(cp)S.cap[c].push(cp);
 for(const k of'wb')S.check[k]=attacked(S,S.b.indexOf(k+'K'),k==='w'?'b':'w');
 for(const k of'wb')if(!canMove(S,k)){S.status='over';if(S.check[k]){S.winner=k==='w'?'b':'w';S.why='mate'}else{S.winner=null;S.why='stale'}}
 return{ok:1}}
function canMove(S,c){for(let i=0;i<64;i++)if(S.b[i]&&S.b[i][0]===c&&legal(S,i).length)return true;return false}
function selfTest(){const R=[],ck=(n,v)=>R.push([n,!!v]);let T=fresh(0,1000);
 ck('0.0s White e2→e4 accepted',tryMove(T,'w',52,36,0).ok);
 ck('0.2s Black e7→e5 accepted (White cooldown does not affect Black)',tryMove(T,'b',12,28,200).ok);
 ck('0.5s White second move rejected',!tryMove(T,'w',62,45,500).ok);
 ck('0.7s Black second move rejected',!tryMove(T,'b',6,21,700).ok);
 ck('1.0s White moves again',tryMove(T,'w',62,45,1000).ok);
 ck('1.2s Black moves again',tryMove(T,'b',1,18,1200).ok);
 ck('Rejected attempts did not extend cooldown (White ready at 2.0s)',T.ready.w===2000);
 T=fresh(0,1000);ck('Illegal move rejected',!tryMove(T,'w',52,20,0).ok);ck('Illegal move did not start cooldown',tryMove(T,'w',52,36,1).ok);
 ck('Cannot move enemy pieces',!tryMove(T,'w',12,28,5000).ok);
 T=fresh(0,1000);T.b.fill(null);T.b[60]='wK';T.b[7]='bK';T.b[14]='bP';T.b[15]='bP';T.b[56]='wR';
 {const keep=S,lv=MODE.lv;S=T;MODE.lv='hard';const mv=aiPick('w');S=keep;MODE.lv=lv;ck('Hard AI finds mate in one (Ra8#)',mv&&mv[0]===56&&mv[1]===0)}
 ck('Back-rank checkmate ends the game, White wins',tryMove(T,'w',56,0,0).ok&&T.status==='over'&&T.winner==='w'&&T.why==='mate');
 ck('No moves accepted after game over',!tryMove(T,'b',14,22,9999).ok);
 T=fresh(0,1000);T.b.fill(null);T.b[60]='wK';T.b[1]='bK';T.b[4]='bR';T.b[48]='wP';T.b[24]='wR';T.b[7]='wQ';for(const k of'wb')T.check[k]=attacked(T,T.b.indexOf(k+'K'),k==='w'?'b':'w');
 ck('Check detected on White king',T.check.w);ck('In check: unrelated pawn move rejected',!tryMove(T,'w',48,40,0).ok);
 ck('In check: block with rook allowed',legal(T,24).some(m=>m.to===28));ck('In check: unrelated rook move rejected',!legal(T,24).some(m=>m.to===25));
 ck('In check: capturing the attacker allowed',legal(T,7).some(m=>m.to===4));ck('In check: king may step to safety',legal(T,60).some(m=>m.to===59));
 ck('Opponent keeps moving while White is in check',tryMove(T,'b',1,9,0).ok);
 T=fresh(0,1000);T.b.fill(null);T.b[60]='wK';T.b[4]='bK';T.b[56]='wR';T.b[40]='bP';
 ck('Capture accepted',tryMove(T,'w',56,40,0).ok);ck('Opponent unaffected by capture recovery',tryMove(T,'b',4,5,100).ok);
 ck('Capturing piece still recovering at 1.0s',!tryMove(T,'w',40,32,1000).ok);ck('Other White pieces move at 1.0s',tryMove(T,'w',60,59,1000).ok);
 ck('Recovered piece moves after 1.5s',tryMove(T,'w',40,32,2000).ok);return R}

module.exports={fresh,tryMove,legal,attacked,canMove,sqn};
