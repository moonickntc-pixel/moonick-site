(function(){
'use strict';
var EPS=1e-9, W=400, LM=44, RM=8;
var COL={up:'#c2761a',low:'#2f6c8f'}, TINT={up:'rgba(194,118,26,.16)',low:'rgba(47,108,143,.16)'};
var VN={up:'上聲部',low:'下聲部'}, VMARK={up:'▲',low:'▼'};
var BASE={4:'全',3:'附點二分',2:'二分',1.5:'附點四分',1:'四分',0.75:'附點八分',0.5:'八分',0.25:'十六分'};
var BEATS={4:'4 拍',3:'3 拍',2:'2 拍',1.5:'1 拍半',1:'1 拍',0.75:'¾ 拍',0.5:'½ 拍',0.25:'¼ 拍'};
var FR={0.25:'¼',0.5:'½',0.75:'¾'};
var TIP={4:'全音符＝4 拍，整個小節都在響。',3:'附點二分音符＝二分音符（2 拍）再加它的一半（1 拍），共 3 拍。',2:'二分音符＝2 拍，時值等於 2 個四分音符。',1.5:'附點四分音符＝四分音符（1 拍）再加它的一半（½ 拍），共 1 拍半。',1:'四分音符＝1 拍，一拍一下。',0.75:'附點八分音符＝八分音符（½ 拍）再加它的一半（¼ 拍），共 ¾ 拍。',0.25:'十六分音符＝¼ 拍，一拍裡面有 4 個。',0.5:'八分音符＝½ 拍，一拍裡面有 2 個。'};
function $(s){return document.querySelector(s);}
function num(x){var w=Math.floor(x+EPS),f=Math.round((x-w)*4)/4;if(f<EPS)return String(w);return (w>0?String(w):'')+FR[f];}
function nName(d,rest){if(d===4)return rest?'全休止符':'全音符';if(BASE[d])return BASE[d]+(rest?'休止符':'音符');return (rest?'休止符 ':'')+num(d)+' 拍';}
function sName(d,rest){if(rest)return (d===4?'全':BASE[d]||num(d))+'休';return d===4?'全':(BASE[d]||num(d));}
function bt(d){return BEATS[d]||(num(d)+' 拍');}

/* ---------- 設定 ---------- */
var DEF={bpm:60,metro:true,countIn:false,count:'ea',sixteenth:true,dotted:true,inst:'melody'};
function isR(){return S.inst==='rhythm';}
var S=(function(){var o={},k;for(k in DEF)o[k]=DEF[k];try{var j=JSON.parse(localStorage.getItem('rhythm-values-v2')||'{}');for(k in j)if(k in DEF)o[k]=j[k];}catch(e){}return o;})();
function saveS(){try{localStorage.setItem('rhythm-values-v2',JSON.stringify(S));}catch(e){}}

/* ---------- 亂數 ---------- */
function mulberry(a){return function(){a|=0;a=a+0x6D2B79F5|0;var t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
var seedP=(location.search.match(/seed=(\d+)/)||[])[1];
var rnd=seedP?mulberry(parseInt(seedP,10)):Math.random;
function ri(n){return Math.floor(rnd()*n);}
function pick(a){return a[ri(a.length)];}
function shuffle(a){a=a.slice();for(var i=a.length-1;i>0;i--){var j=ri(i+1),t=a[i];a[i]=a[j];a[j]=t;}return a;}

/* ---------- 譜面資料 ---------- */
function place(arr){var t=0;return arr.map(function(x){var o={d:Math.abs(x.d!==undefined?x.d:x),rest:x.d!==undefined?!!x.rest:x<0,t:t};t+=o.d;return o;});}
function tot(a){var s=0;a.forEach(function(x){s+=x.d;});return s;}
function mk(u,l){return {up:place(u),low:place(l)};}
function overlapping(items,k){return items.filter(function(it){return it.t<k-EPS&&it.t+it.d>k-1+EPS;});}
function statusOf(items,k){var e=overlapping(items,k),r=e.filter(function(x){return x.rest;}).length;return r===e.length?'rest':(r===0?'on':'mixed');}
function evText(it,k){var nm=nName(it.d,it.rest);if(it.rest)return '休息（'+nm+'）';var sb=Math.floor(it.t+EPS)+1;if(it.t>=k-1-EPS)return '響（'+nm+(it.d>=1?'，從這一拍開始':'')+'）';return '還在響（'+nm+'，從第 '+sb+' 拍開始）';}
function beatText(items,k){var e=overlapping(items,k);return e.map(function(it){return evText(it,k);}).join('、');}
function sumText(items){return items.map(function(x){return num(x.d);}).join(' ＋ ')+' ＝ '+num(tot(items))+' 拍';}
function modifyVoice(items,k,claim){var a=k-1,b=k,res=[],ins=false;
 items.forEach(function(it){var st=it.t,e=it.t+it.d;if(e<=a+EPS||st>=b-EPS){if(!ins&&st>=b-EPS){res.push({d:1,rest:claim==='rest'});ins=true;}res.push({d:it.d,rest:it.rest});return;}if(st<a-EPS)res.push({d:a-st,rest:it.rest});if(!ins){res.push({d:1,rest:claim==='rest'});ins=true;}if(e>b+EPS)res.push({d:e-b,rest:it.rest});});
 if(!ins)res.push({d:1,rest:claim==='rest'});return place(res);}
function fix4(items){var out=[],t=0;items.forEach(function(it){if(it.t<4-EPS)out.push({d:Math.min(it.d,4-it.t),rest:it.rest});});var s=tot(out);if(s<4-EPS)out.push({d:4-s,rest:true});return place(out);}

/* ---------- 產生小節 ---------- */
function units(p,left,o){
  var U=[],ip=Math.abs(p-Math.round(p))<EPS,ev2=Math.abs(p%2)<EPS;
  if(left<1-EPS){if(Math.abs(left-0.5)<EPS)U.push({items:[0.5],w:1});return U;}
  if(Math.abs(p)<EPS&&left>=4-EPS)U.push({items:[4],w:0.8,rare:1});
  if(Math.abs(p)<EPS&&left>=3-EPS&&o.dotted)U.push({items:[3],w:1.2,nr:1});
  if(ev2&&left>=2-EPS)U.push({items:[2],w:3});
  if(ip&&left>=2-EPS&&o.dotted)U.push({items:[1.5,0.5],w:2,nr:1});
  if(ip&&left>=1-EPS){U.push({items:[1],w:4});U.push({items:[0.5,0.5],w:2.6});}
  if(ip&&left>=1-EPS&&o.sixteenth){U.push({items:[0.25,0.25,0.25,0.25],w:1});U.push({items:[0.5,0.25,0.25],w:1});U.push({items:[0.25,0.25,0.5],w:1});if(o.dotted)U.push({items:[0.75,0.25],w:1.2,nr:1});}
  return U;}
function wpick(U){var s=0;U.forEach(function(u){s+=u.w;});var r=rnd()*s;for(var i=0;i<U.length;i++){r-=U[i].w;if(r<=0)return U[i];}return U[U.length-1];}
function mergeRests(it){var ch=true;while(ch){ch=false;var t=0;for(var i=0;i<it.length-1;i++){var a=it[i],b=it[i+1],s=a.d+b.d;if(a.rest&&b.rest&&Math.abs(a.d-b.d)<EPS&&(s===1||s===2||s===4)&&Math.abs((t/s)-Math.round(t/s))<EPS){it.splice(i,2,{d:s,rest:true});ch=true;break;}t+=a.d;}}return it;}
function genVoice(T,o,rp){
  var out=[],p=0,guard=0;
  while(p<T-EPS&&guard++<40){
    var U=units(p,T-p,o);if(!U.length){out.push({d:T-p,rest:false});p=T;break;}
    var u=wpick(U),its=u.items.map(function(d){return {d:d,rest:false};});
    if(rnd()<rp*(u.rare?0.35:1)){var el=[];its.forEach(function(x,i){if(!u.nr||x.d<1)if([0.25,0.5,1,2,4].indexOf(x.d)>=0)el.push(i);});if(u.items.length>1&&u.items[0]===0.5&&u.items[1]===0.5)el=[ri(2)];if(el.length)its[pick(el)].rest=true;}
    its.forEach(function(x){out.push(x);});p+=u.items.reduce(function(a,b){return a+b;},0);
  }
  mergeRests(out);
  return out;}
function sig(a){return a.map(function(x){return (x.rest?'-':'')+x.d;}).join(',');}
function genMeasure(o,rp){
  rp=rp===undefined?0.2:rp;
  for(var n=0;n<60;n++){var u=genVoice(4,o,rp),l=genVoice(4,o,rp);
    if(sig(u)===sig(l))continue;
    if(u.every(function(x){return x.rest;})||l.every(function(x){return x.rest;}))continue;
    if(u.length===1&&l.length===1)continue;
    return {up:place(u),low:place(l)};}
  return mk([2,2],[1,1,1,1]);}
function genTotalVoice(T,o){for(var n=0;n<40;n++){var a=genVoice(T,o,0.12);if(a.length>=2&&!a.every(function(x){return x.rest;})&&Math.abs(tot(a)-T)<EPS)return a;}return place([1,1,1,0.5].concat(T>=4?[0.5]:[]));}

/* ---------- 音訊 ---------- */
function tone(ctx,dest,st,en,f,type,pk){var o=ctx.createOscillator(),g=ctx.createGain();o.type=type;o.frequency.value=f;g.gain.setValueAtTime(0.0001,st);g.gain.exponentialRampToValueAtTime(pk,st+0.012);g.gain.exponentialRampToValueAtTime(pk*0.72,Math.max(st+0.02,en-0.03));g.gain.exponentialRampToValueAtTime(0.0001,en);o.connect(g);g.connect(dest);o.start(st);o.stop(en+0.02);}
function click(ctx,dest,st,acc){var o=ctx.createOscillator(),g=ctx.createGain();o.type='square';o.frequency.value=acc?2200:1500;g.gain.setValueAtTime(0.0001,st);g.gain.exponentialRampToValueAtTime(acc?0.12:0.08,st+0.002);g.gain.exponentialRampToValueAtTime(0.0001,st+0.035);o.connect(g);g.connect(dest);o.start(st);o.stop(st+0.05);}
var NB=null;
function noiseBuf(ctx){if(!NB||NB.sampleRate!==ctx.sampleRate){var len=Math.floor(ctx.sampleRate*0.15);NB=ctx.createBuffer(1,len,ctx.sampleRate);var d=NB.getChannelData(0);for(var i=0;i<len;i++)d[i]=Math.random()*2-1;}return NB;}
function hit(ctx,dest,st,v){
  var n=ctx.createBufferSource(),bp=ctx.createBiquadFilter(),g=ctx.createGain();n.buffer=noiseBuf(ctx);bp.type='bandpass';bp.frequency.value=v==='up'?4200:1500;bp.Q.value=0.8;
  g.gain.setValueAtTime(v==='up'?0.32:0.5,st);g.gain.exponentialRampToValueAtTime(0.0001,st+0.09);n.connect(bp);bp.connect(g);g.connect(dest);n.start(st);n.stop(st+0.1);
  var o=ctx.createOscillator(),g2=ctx.createGain();o.type='sine';o.frequency.setValueAtTime(v==='up'?1100:190,st);o.frequency.exponentialRampToValueAtTime(v==='up'?700:70,st+0.08);
  g2.gain.setValueAtTime(v==='up'?0.18:0.55,st);g2.gain.exponentialRampToValueAtTime(0.0001,st+0.1);o.connect(g2);g2.connect(dest);o.start(st);o.stop(st+0.12);}
function synth(ctx,dest,events,t0,spb,o){
  var ci=o.countIn||0,i;
  for(i=-ci;i<o.total;i++){if(i<0)click(ctx,dest,t0+(i+ci)*spb,i===-ci);else if(o.metro)click(ctx,dest,t0+(i+ci)*spb,i%4===0);}
  events.forEach(function(ev){var st=t0+(ev.t+ci)*spb;if(o.inst==='rhythm'){hit(ctx,dest,st,ev.v);return;}var dur=ev.d*spb,gap=Math.min(0.06,dur*0.18),en=st+dur-gap;tone(ctx,dest,st,en,ev.v==='up'?783.99:261.63,'triangle',ev.v==='up'?0.2:0.34);});}
var JOBS={},LOG=[];
var Player={ctx:null,key:null,job:null,raf:0,master:null,
  ensure:function(){if(!this.ctx){var AC=window.AudioContext||window.webkitAudioContext;this.ctx=new AC();}if(this.ctx.state==='suspended'&&this.ctx.resume)this.ctx.resume();return this.ctx;},
  start:function(key,job){this.stop();var ctx=this.ensure(),spb=60/S.bpm,ci=S.countIn?4:0,t0=ctx.currentTime+0.12,self=this;
    var m=ctx.createGain();m.connect(ctx.destination);this.master=m;
    synth(ctx,m,job.events,t0,spb,{metro:S.metro,total:job.total,countIn:ci,inst:S.inst});
    this.key=key;this.job=job;mark(key);LOG.push({key:key,events:job.events,total:job.total,bpm:S.bpm,inst:S.inst});
    var w0=performance.now()+120+ci*spb*1000,wEnd=w0+job.total*spb*1000+120;
    (function tick(){var n=performance.now();if(n>=wEnd){self.stop();return;}setPH(job.svg,(n-w0)/(spb*1000));self.raf=requestAnimationFrame(tick);})();},
  stop:function(){cancelAnimationFrame(this.raf);if(this.master){try{this.master.disconnect();}catch(e){}this.master=null;}if(this.job)setPH(this.job.svg,null);this.job=null;this.key=null;mark(null);}};
function mark(key){var bs=document.querySelectorAll('[data-play]');for(var i=0;i<bs.length;i++){var on=bs[i].getAttribute('data-play')===key;bs[i].classList.toggle('on',on);var pi=bs[i].querySelector('.pi');if(pi)pi.textContent=on?'■':'▶';}}
function setPH(id,t){var svg=document.getElementById(id);if(!svg)return;var ph=svg.querySelector('.ph');if(!ph)return;if(t==null||t<0){ph.setAttribute('visibility','hidden');return;}var x=parseFloat(svg.getAttribute('data-lm'))+t*parseFloat(svg.getAttribute('data-bw'));ph.setAttribute('x1',x);ph.setAttribute('x2',x);ph.setAttribute('visibility','visible');}
function evOf(m,voices){var ev=[];voices.forEach(function(v){(m[v]||[]).forEach(function(it){if(!it.rest&&!it.tiein)ev.push({t:it.t,d:it.d,v:v});if(it.rest&&(it.ext||it.extnew))ev.push({t:it.t,d:it.d,v:v});if(it.rehit!==undefined)ev.push({t:it.rehit,d:0.1,v:v});if(it.ghost!==undefined)ev.push({t:it.ghost,d:0.1,v:v});});});return ev;}
function reg(key,m,voices,svg,total){var t=total||Math.max(4,Math.ceil(Math.max(tot(m.up||[]),tot(m.low||[]))-EPS));JOBS[key]={events:evOf(m,voices),total:t,svg:svg};}
function pbtn(key,label,cls){return '<button class="btn '+(cls||'')+'" data-play="'+key+'"><span class="pi">▶</span> '+label+'</button>';}

/* ---------- 譜面繪製 ---------- */
function restGlyph(x,d,vk,col){
  var up=vk==='up',cy=up?76:98,dot=false,b=d;if(d===3){b=2;dot=true;}else if(d===1.5){b=1;dot=true;}else if(d===0.75){b=0.5;dot=true;}
  var s='';
  if(b===4){var y=up?74:94;s+='<rect x="'+(x-7)+'" y="'+y+'" width="14" height="5" fill="'+col+'"/>';cy=y+2;}
  else if(b===2){var y2=up?84:104;s+='<rect x="'+(x-7)+'" y="'+(y2-5)+'" width="14" height="5" fill="'+col+'"/>';cy=y2-2;}
  else if(b===1){s+='<path d="M'+(x-2.5)+' '+(cy-11)+' L'+(x+3)+' '+(cy-5)+' L'+(x-3)+' '+(cy+1.5)+' L'+(x+2.5)+' '+(cy+7.5)+' Q'+(x-4.5)+' '+(cy+6)+' '+(x-3)+' '+(cy+12)+'" fill="none" stroke="'+col+'" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>';}
  else if(b===0.5){s+='<path d="M'+(x+3.5)+' '+(cy-8)+' L'+(x-2.5)+' '+(cy+10)+'" stroke="'+col+'" stroke-width="2.2" stroke-linecap="round"/><circle cx="'+(x-2.5)+'" cy="'+(cy-4)+'" r="3" fill="'+col+'"/><path d="M'+(x-2.5)+' '+(cy-4)+' Q'+(x+1.5)+' '+(cy-4)+' '+(x+3.5)+' '+(cy-8)+'" fill="none" stroke="'+col+'" stroke-width="2"/>';}
  else {s+='<path d="M'+(x+4.5)+' '+(cy-9)+' L'+(x-3.5)+' '+(cy+12)+'" stroke="'+col+'" stroke-width="2.2" stroke-linecap="round"/><circle cx="'+(x-1)+'" cy="'+(cy-5)+'" r="2.8" fill="'+col+'"/><circle cx="'+(x-3)+'" cy="'+(cy+2)+'" r="2.8" fill="'+col+'"/><path d="M'+(x-1)+' '+(cy-5)+' Q'+(x+2.5)+' '+(cy-5)+' '+(x+4.5)+' '+(cy-9)+'" fill="none" stroke="'+col+'" stroke-width="2"/>';}
  if(dot)s+='<circle cx="'+(x+10)+'" cy="'+(cy-3)+'" r="2" fill="'+col+'"/>';
  return s;}
function groupsOf(items){var gs=[],cur=null;items.forEach(function(it,i){if(!it.rest&&it.d<1-EPS){var b=Math.floor(it.t+EPS);if(cur&&cur.b===b&&cur.last===i-1){cur.idx.push(i);cur.last=i;}else{cur={b:b,idx:[i],last:i};gs.push(cur);}}});return gs;}
function voiceSVG(items,vk,X){
  var col=COL[vk],up=vk==='up',cy=up?69:99,s='',gs=groupsOf(items),beamed={};
  gs.forEach(function(g){if(g.idx.length>=2)g.idx.forEach(function(i){beamed[i]=1;});});
  function sx(it){return X(it.t)+3+7+(up?5.7:-5.7);}
  var tip=up?cy-32:cy+32;
  items.forEach(function(it,i){
    var x0=X(it.t)+3;
    if(it.rest){s+=restGlyph(x0+8,it.d,vk,col);return;}
    var cx=x0+7,hollow=it.d>=2-EPS,whole=it.d>=4-EPS;
    if(whole)s+='<ellipse cx="'+cx+'" cy="'+cy+'" rx="7.6" ry="5" fill="#fff" stroke="'+col+'" stroke-width="2.4"/><ellipse cx="'+cx+'" cy="'+cy+'" rx="3" ry="4.2" fill="'+col+'" transform="rotate(-25 '+cx+' '+cy+')" opacity=".0"/>';
    else s+='<ellipse cx="'+cx+'" cy="'+cy+'" rx="6.6" ry="4.7" transform="rotate(-20 '+cx+' '+cy+')" fill="'+(hollow?'#fff':col)+'" stroke="'+col+'" stroke-width="'+(hollow?2.2:1)+'"/>';
    if(!whole){var x=sx(it);s+='<line x1="'+x+'" y1="'+(up?cy-1:cy+1)+'" x2="'+x+'" y2="'+tip+'" stroke="'+col+'" stroke-width="2"/>';
      if(!beamed[i]&&it.d<1-EPS){var n=it.d<=0.25+EPS?2:1;for(var k=0;k<n;k++){var yy=up?tip+k*7:tip-k*7;s+='<path d="M'+x+' '+yy+(up?' c0 8 11 10 9 22':' c0 -8 11 -10 9 -22')+'" fill="none" stroke="'+col+'" stroke-width="2.6" stroke-linecap="round"/>';}}}
    if(it.d===3||it.d===1.5||it.d===0.75)s+='<circle cx="'+(cx+12)+'" cy="'+cy+'" r="2.1" fill="'+col+'"/>';
  });
  gs.forEach(function(g){if(g.idx.length<2)return;var f=items[g.idx[0]],l=items[g.idx[g.idx.length-1]],x1=sx(f)-1,x2=sx(l)+1;
    function bar(a,b,k){var y=up?tip+k*7:tip-k*7-4.5;return '<rect x="'+a+'" y="'+y+'" width="'+(b-a)+'" height="4.5" fill="'+col+'"/>';}
    s+=bar(x1,x2,0);
    var r=[];g.idx.forEach(function(i,pos){if(items[i].d<=0.25+EPS){if(r.length&&r[r.length-1].last===pos-1){r[r.length-1].last=pos;}else r.push({first:pos,last:pos});}});
    r.forEach(function(q){var a=sx(items[g.idx[q.first]]),b=sx(items[g.idx[q.last]]);if(q.first===q.last){if(q.first===0)b=a+9;else a=a-9;}s+=bar(a-(q.first===q.last?0:1),b+1,1);});
  });
  return s;}
function labelFor(it,w){var nm=nName(it.d,it.rest);if(w>=76)return [nm,bt(it.d)];if(w>=46)return [sName(it.d,it.rest),num(it.d)+' 拍'];if(w>=30)return [it.rest?'休':sName(it.d,false),''];if(w>=14)return [it.rest?'休':num(it.d),''];return ['',''];}
function bar(it,vk,X,bw,y,h){
  var x=X(it.t)+1,w=it.d*bw-2,col=COL[vk],s='',lb=labelFor(it,w);
  if(it.rest)s+='<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="6" fill="#fff" stroke="'+col+'" stroke-width="2" stroke-dasharray="4 3"/>';
  else s+='<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="6" fill="'+col+'"/>';
  var tc=it.rest?col:'#fff',sh=0,fs=12.5;
  if(it.xs){
    var xa=X(it.xs[0])+1,xb=X(it.xs[1])-1;
    if(!document.getElementById('extpat'))s+='<defs><pattern id="extpat" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="'+col+'" stroke-width="2.4" opacity=".55"/></pattern></defs>';
    if(it.rest)s+='<rect x="'+xa+'" y="'+y+'" width="'+(xb-xa)+'" height="'+h+'" rx="4" fill="url(#extpat)"/>';
    else s+='<rect x="'+xa+'" y="'+y+'" width="'+(xb-xa)+'" height="'+h+'" rx="4" fill="none" stroke="#fff" stroke-width="2.5" stroke-dasharray="6 3"/>';
    var ay=y+6;s+='<path d="M'+xa+' '+(ay+6)+' Q'+((xa+xb)/2)+' '+(ay-7)+' '+xb+' '+(ay+6)+'" fill="none" stroke="'+(it.rest?col:'#fff')+'" stroke-width="2.4"/>';
  }
  if((it.ext||it.extnew)&&it.rest&&!it.xs){
    if(!document.getElementById('extpat'))s+='<defs><pattern id="extpat" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="'+col+'" stroke-width="2.4" opacity=".55"/></pattern></defs>';
    s+='<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="6" fill="url(#extpat)"/>';
    tc=col;}
  if((it.ext||it.extnew)&&!it.xs){s+='<path d="M'+(x+7)+' '+(y+5)+' Q'+(x+w/2)+' '+(y-3)+' '+(x+w-7)+' '+(y+5)+'" fill="none" stroke="#fff" stroke-width="2.2"/>';}
  if(lb[0]&&lb[1]){s+='<text x="'+(x+w/2+sh)+'" y="'+(y+h/2-2)+'" text-anchor="middle" font-size="12.5" font-weight="800" fill="'+tc+'">'+lb[0]+'</text><text x="'+(x+w/2+sh)+'" y="'+(y+h/2+13)+'" text-anchor="middle" font-size="11.5" font-weight="700" fill="'+tc+'">'+lb[1]+'</text>';}
  else if(lb[0])s+='<text x="'+(x+w/2+sh)+'" y="'+(y+h/2+5)+'" text-anchor="middle" font-size="12" font-weight="800" fill="'+tc+'">'+lb[0]+'</text>';
  return s;}
function subLines(L,mode,X,y1,y2){var s='',i,q;if(mode==='num')return s;
  for(i=0;i<L;i++){for(q=1;q<4;q++){if(mode==='and'&&q!==2)continue;var x=X(i+q/4);s+='<line x1="'+x+'" y1="'+y1+'" x2="'+x+'" y2="'+y2+'" stroke="#e3ddd2" stroke-width="'+(q===2?1:0.7)+'" stroke-dasharray="'+(q===2?'2 3':'1 4')+'"/>';}}
  return s;}
function countRow(L,mode,X,hy,my,ly){var s='';
  countLabels(L,mode).forEach(function(c){var f=Math.round((c.t-Math.floor(c.t+EPS))*4),cx=X(c.t);
    if(f===0){var anc='middle';s+='<text x="'+cx+'" y="'+(ly)+'" text-anchor="'+anc+'" font-size="15" font-weight="900" fill="#111">'+c.s+'</text>';return;}
    if(f===2){s+='<text x="'+cx+'" y="'+my+'" text-anchor="middle" font-size="12.5" font-weight="700" fill="#6f6f6a">'+c.s+'</text>';return;}
    s+='<text x="'+cx+'" y="'+hy+'" text-anchor="middle" font-size="11" font-weight="600" fill="#8a8a85">'+c.s+'</text>';});
  return s;}
function countLabels(L,mode){var a=[],i;for(i=0;i<L;i++){a.push({t:i,s:String(i+1),big:1});if(mode==='and'||mode==='ea')a.push({t:i+0.5,s:'&'});if(mode==='ea'){a.push({t:i+0.25,s:'e'});a.push({t:i+0.75,s:'a'});}}return a;}
/* o:{id,staff,timeline,show:{up,low},hl:{v,i},beat,L,only} */
function measureSVG(m,o){
  var show=o.show||{up:true,low:true},staff=o.staff!==false,tl=o.timeline!==false;
  var L=o.L||Math.max(4,Math.ceil(Math.max(tot(m.up),tot(m.low))-EPS));
  var bw=(W-LM-RM)/L;function X(t){return LM+t*bw;}
  var rows=o.only?['up','low'].filter(function(v){return show[v];}):['up','low'];
  var HY=S.count==='ea',ty=staff?(HY?172:148):(HY?50:30),H,RS=isR()?22:0,RH=42+RS;H=tl?ty+rows.length*RH:(HY?166:142);
  var s='<svg id="'+o.id+'" class="score" viewBox="0 0 '+W+' '+H+'" data-lm="'+LM+'" data-bw="'+bw+'" role="img" aria-label="'+(o.label||'一小節的譜面和拍數時間軸')+'">';
  if(o.beat)s+='<rect x="'+X(o.beat-1)+'" y="0" width="'+bw+'" height="'+H+'" fill="rgba(183,128,76,.2)"/>';
  var i;s+=subLines(L,S.count,X,26,H);
  for(i=0;i<=L;i++){s+='<line x1="'+X(i)+'" y1="'+(i===0?0:24)+'" x2="'+X(i)+'" y2="'+H+'" stroke="'+(i===4?'#333':'#cfc8bb')+'" stroke-width="'+(i===4?2:1)+'" '+(i===4?'':'stroke-dasharray="3 3"')+'/>';}
  s+=countRow(L,S.count,X,12,18,S.count==='ea'?18:24);
  if(staff){
    var ex=L>4?X(L):X(4)+3;
    var DY=HY?24:0;
    [64,74,84,94,104].forEach(function(y){s+='<line x1="6" y1="'+(y+DY)+'" x2="'+ex+'" y2="'+(y+DY)+'" stroke="#555" stroke-width="1.2"/>';});
    s+='<line x1="6" y1="'+(64+DY)+'" x2="6" y2="'+(104+DY)+'" stroke="#555" stroke-width="1.4"/>';
    s+='<text x="25" y="'+(84+DY)+'" text-anchor="middle" font-size="22" font-weight="900" fill="#222">4</text><text x="25" y="'+(104+DY)+'" text-anchor="middle" font-size="22" font-weight="900" fill="#222">4</text>';
    s+='<line x1="'+X(4)+'" y1="'+(64+DY)+'" x2="'+X(4)+'" y2="'+(104+DY)+'" stroke="#111" stroke-width="2"/><rect x="'+(X(4)+2)+'" y="'+(64+DY)+'" width="3" height="40" fill="#111"/>';
    if(o.hl){var hv=o.hl.v,hi=m[hv][o.hl.i],hx=X(hi.t)+3,up=hv==='up';var y1=(up?31:88)+DY,y2=(up?82:136)+DY;s+='<rect x="'+(hx-3)+'" y="'+y1+'" width="'+(hi.rest?22:26)+'" height="'+(y2-y1)+'" rx="8" fill="'+TINT[hv]+'" stroke="'+COL[hv]+'" stroke-width="2" stroke-dasharray="5 3"/><text x="'+(hx+11)+'" y="'+(up?27:150)+'" text-anchor="middle" font-size="16" font-weight="900" fill="'+COL[hv]+'"></text>';}
    ['up','low'].forEach(function(v){if(show[v])s+='<g transform="translate(0,'+DY+')">'+voiceSVG(m[v],v,X)+'</g>';});
  }
  if(tl){
    var ry=ty;
    rows.forEach(function(v){
      var by=ry+RS;
      s+='<text x="4" y="'+(by+22)+'" font-size="13" font-weight="900" fill="'+COL[v]+'">'+VMARK[v]+VN[v].charAt(0)+'</text>';
      if(show[v]){
        m[v].forEach(function(it){s+=bar(it,v,X,bw,by,38);});
        if(RS)m[v].forEach(function(it){if(it.rest||it.ext||it.tiein)return;var cx=X(it.t)+1;s+='<line x1="'+cx+'" y1="'+(ry+11)+'" x2="'+cx+'" y2="'+by+'" stroke="'+COL[v]+'" stroke-width="2"/><circle cx="'+cx+'" cy="'+(ry+6)+'" r="4.4" fill="'+COL[v]+'" stroke="#fff" stroke-width="1.2"/>';});
        if(RS)m[v].forEach(function(it,ii){if(!it.tiein)return;var cx=X(it.t)+1,px=ii>0?X(m[v][ii-1].t)+1:cx-26;if(px>cx-14)px=cx-14;s+='<path d="M'+px+' '+(ry+9)+' Q'+((px+cx)/2)+' '+(ry-7)+' '+cx+' '+(ry+9)+'" fill="none" stroke="'+COL[v]+'" stroke-width="2.2"/>';});
        if(RS)m[v].forEach(function(it){[it.rehit,it.ghost].forEach(function(tt){if(tt===undefined)return;var cx=X(tt)+1;s+='<line x1="'+cx+'" y1="'+(ry+11)+'" x2="'+cx+'" y2="'+by+'" stroke="'+COL[v]+'" stroke-width="2" stroke-dasharray="3 2"/><circle cx="'+cx+'" cy="'+(ry+6)+'" r="5" fill="#fff" stroke="'+COL[v]+'" stroke-width="2.4" stroke-dasharray="3 2"/>';});});}

      else s+='<rect x="'+X(0)+'" y="'+ry+'" width="'+(4*bw)+'" height="38" rx="6" fill="#f2f0eb" stroke="#d8d2c6" stroke-dasharray="3 3"/><text x="'+X(2)+'" y="'+(ry+24)+'" text-anchor="middle" font-size="12.5" fill="#8a8a85">（先不看）</text>';
      ry+=RH;});
  }
  if(o.nd&&o.beat){var nx=X(o.beat-1)+bw/2,top=o.staff===false?26:26;s+='<rect x="'+(nx-31)+'" y="'+top+'" width="62" height="19" rx="9" fill="#fff" stroke="#8d3b32" stroke-width="2" stroke-dasharray="4 2"/><text x="'+nx+'" y="'+(top+14)+'" text-anchor="middle" font-size="12.5" font-weight="900" fill="#8d3b32">'+o.nd+'</text><line x1="'+nx+'" y1="'+(top+19)+'" x2="'+nx+'" y2="'+ty+'" stroke="#8d3b32" stroke-width="1.5" stroke-dasharray="3 2"/>';}
  s+='<line class="ph" x1="0" x2="0" y1="0" y2="'+H+'" stroke="#111" stroke-width="2.5" visibility="hidden"/></svg>';
  return s;}
/* 單排長條（卡片用）；items 已含 t；total 拍 */
function barSVG(id,items,vk,total,o){o=o||{};var bw=(W-LM+30-RM)/total,LM2=6;bw=(W-LM2-RM)/total;function X(t){return LM2+t*bw;}
  var H=64,HY=S.count==='ea',RS=isR()?22:0;if(HY)H+=24;H+=RS;var s='<svg id="'+id+'" viewBox="0 0 '+W+' '+H+'" data-lm="'+LM2+'" data-bw="'+bw+'" role="img" aria-label="'+(o.label||'拍數時間軸')+'" style="width:100%;height:auto;display:block">';
  var i;s+=subLines(total,S.count,X,26,H);for(i=0;i<=total;i++){s+='<line x1="'+X(i)+'" y1="'+(HY?26:16)+'" x2="'+X(i)+'" y2="'+H+'" stroke="#cfc8bb" stroke-width="1" stroke-dasharray="3 3"/>';}s+=countRow(total,S.count,X,12,18,S.count==='ea'?18:24);
  var by=(HY?44:20)+RS;
  items.forEach(function(it){s+=bar(it,vk,X,bw,by,40);});
  if(RS)items.forEach(function(it){if(it.rest||it.ext)return;var cx=X(it.t)+1;s+='<line x1="'+cx+'" y1="'+(by-3)+'" x2="'+cx+'" y2="'+by+'" stroke="'+COL[vk]+'" stroke-width="2"/><circle cx="'+cx+'" cy="'+(by-7)+'" r="4.4" fill="'+COL[vk]+'" stroke="#fff" stroke-width="1.2"/>';});
  s+='<line class="ph" x1="0" x2="0" y1="0" y2="'+H+'" stroke="#111" stroke-width="2.5" visibility="hidden"/></svg>';return s;}
function symSVG(d,vk){ /* 學習卡左邊：單顆音符 + 休止符 */
  var m={up:[],low:[]};var it={d:d,t:0,rest:false},rs={d:d,t:0,rest:true};
  var bw=60;function X(t){return 8+t*bw;}
  var h=1,s='<svg class="sym" viewBox="0 26 220 104" role="img" aria-label="'+nName(d,false)+'與'+nName(d,true)+'的樣子"><g>';
  [64,74,84,94,104].forEach(function(y){s+='<line x1="6" y1="'+y+'" x2="214" y2="'+y+'" stroke="#666" stroke-width="1.2"/>';});
  s+='<g transform="translate(12,0)">'+voiceSVG([it],'up',function(t){return t*bw;})+'</g>';
  s+='<g transform="translate(116,0)">'+restGlyph(14,d,'up','#c2761a')+'</g>';
  s+='</g><text x="30" y="125" font-size="12.5" font-weight="700" fill="#6f6f6a" text-anchor="middle">音符</text><text x="140" y="125" font-size="12.5" font-weight="700" fill="#6f6f6a" text-anchor="middle">休止符</text></svg>';
  return s;}

/* ---------- 狀態 ---------- */
var ST={tab:'learn',two:{ex:0,view:'both',beat:1},prac:{type:'all',q:null,pick:null,firstPick:null,n:0,ok:0},quiz:{state:'start',list:[],i:0,ans:[],pick:null}};
var EXS=[
 {up:[2,2],low:[1,1,1,1],h:'上聲部的二分音符響 2 拍，這 2 拍裡下聲部響了 2 個四分音符。',hr:'上聲部敲 1 下，隔 2 拍再敲下一下；同一段時間下聲部每 1 拍敲 1 下，共 2 下。'},
 {up:[1,1,1,1],low:[4],h:'下聲部是一個全音符，從第 1 拍一直響到第 4 拍；上聲部一拍一個。',hr:'下聲部只在第 1 拍敲 1 下，之後 4 拍都沒有新的一下；上聲部每 1 拍敲 1 下。'},
 {up:[1,-1,1,1],low:[2,1,1],h:'第 2 拍上聲部休息，可是下聲部的二分音符還在響，所以不是整個小節都安靜。',hr:'第 2 拍上聲部是休止符，沒敲；下聲部的二分音符是第 1 拍敲下去的，第 2 拍也沒有新的一下。'},
 {up:[1.5,0.5,1,1],low:[2,2],h:'上聲部的附點四分音符有 1 拍半，後面接一個八分音符湊成 2 拍。',hr:'上聲部的附點四分音符：敲 1 下之後，隔 1 拍半才到下一個音。'},
 {up:[0.5,0.5,1,-1,1],low:[2,-2],h:'下聲部後半小節 2 拍都在休息，上聲部卻還在響。',hr:'下聲部後半小節 2 拍都是休止符，沒敲；上聲部還在敲。'},
 {up:[2,1,-1],low:[3,1],h:'下聲部的附點二分音符有 3 拍；第 4 拍上聲部休息，下聲部換新的音。',hr:'下聲部的附點二分音符：第 1 拍敲 1 下，隔 3 拍；第 4 拍上聲部是休止符，下聲部有新的一下。'},
 {up:[0.5,0.5,0.5,0.5,2],low:[1,1,2],h:'上聲部前 2 拍是 4 個八分音符，下聲部同一段時間是 2 個四分音符。',hr:'上聲部前 2 拍敲了 4 下，下聲部同一段時間敲了 2 下。'},
 {up:[0.75,0.25,1,2],low:[2,1,1],s16:1,h:'附點八分音符加十六分音符＝1 拍，聽聽看它們的比例。',hr:'附點八分音符加十六分音符＝1 拍：敲 1 下，隔 ¾ 拍再敲 1 下。'},
 {up:[0.25,0.25,0.5,1,2],low:[1,1,2],s16:1,h:'第 1 拍上聲部有 3 個音，下聲部只有 1 個四分音符。',hr:'第 1 拍上聲部敲了 3 下，下聲部只敲 1 下。'}];
function exList(){return EXS.filter(function(e){return !e.s16||S.sixteenth;});}

/* ---------- 題目 ---------- */
function allowed(){var a=[4,2,1,0.5];if(S.dotted){a.push(3);a.push(1.5);}if(S.sixteenth){a.push(0.25);if(S.dotted)a.push(0.75);}return a.sort(function(x,y){return x-y;});}
function optsFor(d){var al=allowed(),i=al.indexOf(d);if(i<0){al.push(d);al.sort(function(x,y){return x-y;});i=al.indexOf(d);}var c=al.filter(function(x){return x!==d;});c.sort(function(a,b){return Math.abs(al.indexOf(a)-i)-Math.abs(al.indexOf(b)-i)+(rnd()-0.5)*1.2;});var r=[d].concat(c.slice(0,3));return r.sort(function(x,y){return x-y;});}
function genA(){var o=S;for(var n=0;n<50;n++){var m=genMeasure(o,0.22),v=pick(['up','low']),idx=ri(m[v].length),it=m[v][idx];if(it.rest&&rnd()<0.5)continue;
  if(m[v].length<2)continue;
  return {kind:'A',m:m,voice:v,idx:idx,item:it,correct:it.d,rest:it.rest,opts:optsFor(it.d).map(function(d){return {v:d,t:bt(d)};}),show:{up:true,low:true},
   prompt:'圖上被框起來的'+(v==='up'?'上聲部（符桿向上）':'下聲部（符桿向下）')+(it.rest?'休止符':'音符')+'，要數幾拍？'};}
  var mm=mk([2,2],[1,1,1,1]);return {kind:'A',m:mm,voice:'up',idx:0,item:mm.up[0],correct:2,rest:false,opts:optsFor(2).map(function(d){return {v:d,t:bt(d)};}),show:{up:true,low:true},prompt:'圖上被框起來的上聲部音符，要數幾拍？'};}
function beatsWord(d){return num(d)+' 拍';}
function beatInfo(items,k){var a=k-1,b=k,on=[],rs=[];
  items.forEach(function(it){if(it.t<b-EPS&&it.t+it.d>a+EPS){(it.rest?rs:on).push(it);}});
  if(isR()){var hits=on.filter(function(it){return it.t>=a-EPS&&it.t<b-EPS;});
    if(hits.length)return {cat:'hit',hits:hits,ev:hits.concat(on.filter(function(it){return hits.indexOf(it)<0;}))};
    if(on.length)return {cat:'no',cont:on,ev:on.concat(rs)};
    return {cat:'no',restOnly:true,ev:rs};}
  if(rs.length)return {cat:'rest',ev:rs.concat(on)};
  var st=on.filter(function(it){return it.t>=a-EPS&&it.t<b-EPS;});
  if(st.length)return {cat:'start',ev:st.concat(on.filter(function(it){return st.indexOf(it)<0;}))};
  return {cat:'cont',ev:on};}
function startBeatText(t){return Math.abs(t-Math.round(t))<EPS?'第 '+(Math.floor(t+EPS)+1)+' 拍':'第 '+(Math.floor(t+EPS)+1)+' 拍和第 '+(Math.floor(t+EPS)+2)+' 拍之間';}
function beatText2(items,k){var I=beatInfo(items,k),n,it;
  if(isR()){
    if(I.cat==='hit'){n=I.hits.map(function(x){return nName(x.d,false);}).join('、');
      return '有敲（敲了 '+I.hits.length+' 下：'+n+'）'+(I.hits.length>1?'，這幾下都在這一拍裡。':'，這一下到下一個音（或休止）之前隔 '+beatsWord(I.hits[0].d)+'。');}
    if(I.cont){it=I.cont[0];return '沒敲（前一個'+nName(it.d,false)+'敲下去之後，還沒到下一個音，隔了 '+beatsWord(it.d)+'，是從'+startBeatText(it.t)+'敲下去的）';}
    n=I.ev.map(function(x){return nName(x.d,true);}).join('、');return '沒敲（'+n+'，休息）';}
  if(I.cat==='start'){var st2=I.ev.filter(function(x){return x.t>=k-1-EPS&&x.t<k-EPS;});n=st2.map(function(x){return nName(x.d,false);}).join('、');return '剛開始響（'+n+'，從這一拍開始響）';}
  if(I.cat==='cont'){it=I.ev[0];return '還在響（'+nName(it.d,false)+'，從'+startBeatText(it.t)+'開始響，還沒結束）';}
  n=I.ev.filter(function(x){return x.rest;}).map(function(x){return nName(x.d,true);}).join('、');return '休息（'+n+'）';}
function modifyVoice2(items,k,claim){
  /* 比對用的「你選的」版本。原則：只改動第 k 拍，其他拍的時值都不變。
     tiein：節奏模式「沒敲」——這一拍裡新開始的音，開頭接在前一個音後面，不算新的一下（不畫敲擊點）
     rehit：節奏模式「有敲」——長音延續中，在拍點多敲一下（多畫一個敲擊點）
     ghost：節奏模式「有敲」——這一拍是休止符，在拍點多畫一個敲擊點（加虛線圓）
     ext：旋律模式「還在響」——前面的音延長過來，蓋住這一拍（斜線區塊＋延長線）
     extnew：旋律模式「還在響」——前面沒有發聲的音，這一拍從拍點開始響 */
  var a=k-1,b=k,I=beatInfo(items,k),res=items.map(cl);
  if(String(I.cat)===String(claim))return res;
  if(claim==='no'){
    res.forEach(function(o){if(!o.rest&&o.t>=a-EPS&&o.t<b-EPS)o.tiein=true;});
    return res;}
  if(claim==='cont'){
    /* 旋律「還在響」：從最近一個發聲的音延長到這一拍結束；中間的休止符畫成延長（斜線）。
       延長區塊只畫到這一拍結束（xs=[起點,終點]），後面的拍不動。 */
    var rs=[];res.forEach(function(it){if(it.rest&&it.t<b-EPS&&it.t+it.d>a+EPS)rs.push(it);});
    if(!rs.length){res.forEach(function(o){o.nodiff=true;});return res;}
    var first=rs[0],fi=res.indexOf(first),src=-1;
    for(var i=fi-1;i>=0;i--){if(!res[i].rest){src=i;break;}}
    var from=src>=0?res[src].t:Math.max(first.t,a);
    if(src>=0)res[src].xs=[res[src].t,Math.min(res[src].t+res[src].d,b)];
    for(var j=Math.max(src+1,0);j<res.length;j++){var it=res[j];if(it.t>=b-EPS)break;
      if(it.rest){it.ext=true;it.xs=[src>=0?it.t:Math.max(it.t,a),Math.min(it.t+it.d,b)];}}
    if(src<0){first.extnew=true;}
    return res;}
  if(claim==='rest'){
    var out=[],put=false;
    res.forEach(function(it){var st=it.t,e=it.t+it.d;
      if(e<=a+EPS||st>=b-EPS){out.push(it);return;}
      if(st<a-EPS){var o1=cl(it);o1.d=a-st;out.push(o1);}
      if(!put){out.push({t:a,d:b-a,rest:true});put=true;}
      if(e>b+EPS){var o2=cl(it);o2.t=b;o2.d=e-b;out.push(o2);}});
    return out;}
  /* hit / start：這一拍開頭有新的音 */
  if(isR()){
    res.forEach(function(it){var st=it.t,e=it.t+it.d;
      if(st<a-EPS&&e>a+EPS){if(it.rest)it.ghost=a;else it.rehit=a;}
      else if(st>=a-EPS&&st<b-EPS&&it.rest)it.ghost=a;});
    return res;}
  var out2=[];
  res.forEach(function(it){var st=it.t,e=it.t+it.d;
    if(st<a-EPS&&e>a+EPS){
      if(!it.rest){var o1=cl(it);o1.d=a-st;out2.push(o1);var n1=cl(it);n1.t=a;n1.d=e-a;out2.push(n1);return;}
      var r1=cl(it);r1.d=a-st;if(r1.d>EPS)out2.push(r1);
      out2.push({t:a,d:Math.min(e,b)-a,rest:false});
      if(e>b+EPS){var r2=cl(it);r2.t=b;r2.d=e-b;out2.push(r2);}
      return;}
    if(st>=a-EPS&&st<b-EPS&&it.rest){
      out2.push({t:st,d:Math.min(e,b)-st,rest:false});
      if(e>b+EPS){var r3=cl(it);r3.t=b;r3.d=e-b;out2.push(r3);}
      return;}
    out2.push(it);});
  return out2;}
function cl(x){var o={t:x.t,d:x.d,rest:!!x.rest};['tiein','rehit','ext','extnew','ghost','nodiff','xs'].forEach(function(f){if(x[f]!==undefined)o[f]=x[f];});return o;}
function genB(){var cats=isR()?['hit','no']:['start','cont','rest'];
  for(var n=0;n<400;n++){var m=genMeasure(S,0.45),v=pick(['up','low']),k=1+ri(4),I=beatInfo(m[v],k);
    if(!isR()&&I.ev.some(function(x){return x.rest;})&&I.cat!=='rest')continue;
    if(isR()&&I.cat==='hit'&&I.ev.length>I.hits.length&&I.ev.some(function(x){return x.rest;}))continue;
    var hasRest=m[v].some(function(x){return x.rest;}),hasLong=m[v].some(function(x){return !x.rest&&x.d>1+EPS;});
    if(!hasRest&&!hasLong&&rnd()<0.8)continue;
    if(isR()){
      return {kind:'B',m:m,voice:v,beat:k,correct:I.cat,opts:[{v:'hit',t:'有敲'},{v:'no',t:'沒敲'}],show:{up:true,low:true},prompt:'第 '+k+' 拍，'+(v==='up'?'上聲部（符桿向上）':'下聲部（符桿向下）')+'有沒有敲？',sub:'只看這一拍裡，有沒有一個「新的」音符的開頭。前一個長音符延續過來，不算新的一下。'};}
    return {kind:'B',m:m,voice:v,beat:k,correct:I.cat,opts:[{v:'start',t:'剛開始響'},{v:'cont',t:'還在響'},{v:'rest',t:'休息'}],show:{up:true,low:true},prompt:'第 '+k+' 拍，'+(v==='up'?'上聲部（符桿向上）':'下聲部（符桿向下）')+'在做什麼？',sub:'這一拍裡的音符剛開始發聲，叫「剛開始響」；前一拍開始的長音還沒結束，叫「還在響」；休止符是「休息」。'};}
  var mm=mk([1,-1,1,1],[2,1,1]);
  if(isR())return {kind:'B',m:mm,voice:'up',beat:2,correct:'no',opts:[{v:'hit',t:'有敲'},{v:'no',t:'沒敲'}],show:{up:true,low:true},prompt:'第 2 拍，上聲部（符桿向上）有沒有敲？'};
  return {kind:'B',m:mm,voice:'up',beat:2,correct:'rest',opts:[{v:'start',t:'剛開始響'},{v:'cont',t:'還在響'},{v:'rest',t:'休息'}],show:{up:true,low:true},prompt:'第 2 拍，上聲部（符桿向上）在做什麼？'};}
function genC(){var v=pick(['up','low']),T=pick([4,4,3,3.5,4.5,5]),items=place(genTotalVoice(T,S)),tt=tot(items),c=Math.abs(tt-4)<EPS?'ok':(tt>4?'over':'under');var m={up:[],low:[]};m[v]=items;var sh={up:false,low:false};sh[v]=true;
  return {kind:'C',m:m,voice:v,correct:c,total:tt,opts:[{v:'ok',t:'剛好 4 拍'},{v:'over',t:'超過 4 拍'},{v:'under',t:'不到 4 拍'}],show:sh,only:true,prompt:(v==='up'?'上聲部（符桿向上）':'下聲部（符桿向下）')+'這一行，拍數加起來跟 4/4 的一小節（4 拍）比，對不對？',sub:'音符和休止符的拍數都要算進去。'};}
function genQ(type){if(type==='A')return genA();if(type==='B')return genB();if(type==='C')return genC();var r=rnd();return r<0.45?genA():(r<0.75?genB():genC());}
function pickText(q,p){for(var i=0;i<q.opts.length;i++)if(String(q.opts[i].v)===String(p))return q.opts[i].t;return String(p);}

/* 回饋 */
function versionFor(q,p){ /* 回傳 {m,show,beat,L,label} */
  if(q.kind==='A'){var d=parseFloat(p),items=q.rest?[{d:1,rest:false},{d:d,rest:true},{d:1,rest:false}]:[{d:d,rest:false}];var m={up:[],low:[]};m[q.voice]=place(items);var sh={up:false,low:false};sh[q.voice]=true;var L=Math.max(4,Math.ceil(tot(m[q.voice])-EPS));return {m:m,show:sh,only:true,L:L};}
  if(q.kind==='B'){var m2={up:q.m.up,low:q.m.low};m2[q.voice]=modifyVoice2(q.m[q.voice],q.beat,p);return {m:m2,show:{up:true,low:true},beat:q.beat,L:4};}
  var it=q.m[q.voice],m3={up:[],low:[]},sh2={up:false,low:false},T=tot(it),res;sh2[q.voice]=true;
  if(p==='ok')res=fix4(it);
  else if(p==='over'){if(T>4+EPS)res=it;else{var f=fix4(it).map(function(x){return {d:x.d,rest:x.rest};});f.push({d:1,rest:false});res=place(f);}}
  else{if(T<4-EPS)res=it;else{var c=[];it.forEach(function(x){if(x.t<3-EPS)c.push({d:Math.min(x.d,3-x.t),rest:x.rest});});res=place(c);}}
  m3[q.voice]=res;return {m:m3,show:sh2,only:true,L:Math.max(4,Math.ceil(tot(res)-EPS))};}
function explain(q,p){
  if(q.kind==='A'){var n=nName(q.correct,q.rest);return '這是'+n+'，要數 '+bt(q.correct)+'。'+(q.rest?n+'和'+nName(q.correct,false)+'的時值一樣，只是不發聲。':TIP[q.correct]);}
  if(q.kind==='B'){var it=q.m[q.voice],t2=beatText2(it,q.beat);return '第 '+q.beat+' 拍，'+VN[q.voice]+'：'+t2+(t2.slice(-1)==='。'?'':'。');}
  var its=q.m[q.voice];return VN[q.voice]+'的拍數：'+sumText(its)+(q.correct==='ok'?'，剛好 4 拍。':(q.correct==='over'?'，比 4 拍多，要刪掉一些。':'，比 4 拍少，要補上音符或休止符。'));}
function fbHTML(q,p,pre,first){
  var ok=String(p)===String(q.correct),s='';
  var revShow=q.show,hl=q.kind==='A'?{v:q.voice,i:q.idx}:null,beat=q.kind==='B'?q.beat:null;
  s+='<div class="fb '+(ok?'ok':'ng')+'"><p class="ft '+(ok?'ok':'ng')+'">'+(ok?'答對了！':'答錯了')+'</p>';
  if(first&&String(first)!==String(q.correct)&&ok)s+='<p style="margin:0 0 6px;font-weight:800;color:#8d3b32">這題第一次答錯，所以不算答對。</p>';
  s+='<p style="margin:0 0 8px">'+explain(q,p)+'</p>';
  s+=measureSVG(q.m,{id:pre+'rev',staff:true,timeline:true,show:revShow,hl:hl,beat:beat,only:false,label:'公布答案：譜面與拍數時間軸'});
  reg(pre+'rev',q.m,['up','low'],pre+'rev');
  s+='<div class="btns">'+pbtn(pre+'rev','聽這一小節','dark')+'</div>';
  if(!ok){
    var vm=versionFor(q,p),vr=versionFor(q,q.correct);
    var tm=q.kind==='C'?(p==='ok'?'題目實際的樣子（共 '+num(tot(vm.m[q.voice]))+' 拍）':'你選的「'+pickText(q,p)+'」，聽起來是這樣（共 '+num(tot(vm.m[q.voice]))+' 拍）'):'你選的：'+pickText(q,p),tr=q.kind==='C'?'正確答案「'+pickText(q,q.correct)+'」的樣子（共 '+num(tot(vr.m[q.voice]))+' 拍）':'正確答案：'+pickText(q,q.correct);
    var voices=q.kind==='B'?['up','low']:[q.voice];
    var mine=vm.m[q.voice]||[],extOn=mine.some(function(x){return x.xs;}),ndOn=mine.some(function(x){return x.nodiff;}),tieOn=mine.some(function(x){return x.tiein;}),ghOn=mine.some(function(x){return x.rehit!==undefined||x.ghost!==undefined;});
    var note='';
    if(q.kind==='B'&&!isR()&&p==='cont'){
      if(extOn)note='<p class="cmp-note">斜線和弧線的地方，是前面的音延長過來的，<b>這拍被延長了</b>。其他拍都沒有變。</p>';
      else if(ndOn)note='<p class="cmp-note">這一拍前面沒有可以延長過來的音，所以畫不出「還在響」的樣子。下面的時間軸和題目一樣，只在這一拍加上「還在響？」的記號，表示你選的答案。</p>';}
    if(q.kind==='B'&&isR()&&p==='no'&&tieOn)note='<p class="cmp-note">弧線表示這個音接在前一個音後面，第 '+q.beat+' 拍沒有新的一下，所以上面沒有敲擊點。每個音的時值都沒有變。</p>';
    if(q.kind==='B'&&isR()&&p==='hit'&&ghOn)note='<p class="cmp-note">虛線圓圈是多出來的一下：照你選的，第 '+q.beat+' 拍有敲。每個音和休止符的時值都沒有變。</p>';
    s+='<div class="cmp"><div class="cmp-row mine"><div class="cmp-tag">'+tm+'</div>'+note+measureSVG(vm.m,{id:pre+'y',staff:false,timeline:true,show:vm.show,only:!!vm.only,L:vm.L,beat:vm.beat,label:tm,nd:ndOn&&q.kind==='B'&&p==='cont'?'還在響？':null})+'<div class="btns">'+pbtn(pre+'y',(q.kind==='C'&&p==='ok'?'聽題目':'聽你選的'),'alt')+'</div></div>';
    reg(pre+'y',vm.m,voices,pre+'y');
    s+='<div class="cmp-row right"><div class="cmp-tag">'+tr+'</div>'+measureSVG(vr.m,{id:pre+'r',staff:false,timeline:true,show:vr.show,only:!!vr.only,L:vr.L,beat:vr.beat,label:tr})+'<div class="btns">'+pbtn(pre+'r','聽正確的','')+'</div></div></div>';
    reg(pre+'r',vr.m,voices,pre+'r');
  }
  return s+'</div>';}
function qBody(q,pick,pre,first,locked){
  var s='<div class="qtext">'+q.prompt+'</div>';
  if(q.sub)s+='<p class="note-small" style="margin:0 0 6px">'+q.sub+'</p>';
  s+='<div class="legend"><span><i class="dot up"></i>▲ 上聲部（符桿向上）</span><span><i class="dot low"></i>▼ 下聲部（符桿向下）</span></div>';
  s+=measureSVG(q.m,{id:pre+'q',staff:true,timeline:false,show:q.show,hl:q.kind==='A'?{v:q.voice,i:q.idx}:null,beat:q.kind==='B'?q.beat:null,label:'題目譜面'});
  reg(pre+'q',q.m,q.kind==='C'?[q.voice]:['up','low'],pre+'q',q.kind==='C'?Math.max(4,Math.ceil(q.total-EPS)):4);
  s+='<div class="btns">'+pbtn(pre+'q','聽題目','alt')+'</div>';
  s+='<div class="opts '+(q.opts.length===3?'':'c2')+'">';
  q.opts.forEach(function(o){var cls='';if(pick!==null){if(String(o.v)===String(q.correct))cls='right';else if(String(o.v)===String(pick))cls='mine';}
    s+='<button class="'+cls+'" data-act="ans" data-v="'+o.v+'"'+(locked?' disabled':'')+'>'+o.t+'</button>';});
  s+='</div>';
  return s;}

/* ---------- 各頁 ---------- */
function legendHTML(){return '<div class="legend"><span><i class="dot up"></i>▲ 上聲部（符桿向上）</span><span><i class="dot low"></i>▼ 下聲部（符桿向下）</span></div>';}
function wallSVG(){var rows=[[4,'全音符'],[2,'二分音符'],[1,'四分音符'],[0.5,'八分音符'],[0.25,'十六分音符']];var L0=74,bw=(W-L0-8)/4,h=26,s='<svg viewBox="0 0 '+W+' '+(rows.length*32+8)+'" style="width:100%;height:auto;display:block" role="img" aria-label="一小節 4 拍切成不同時值的對照牆">';
  rows.forEach(function(r,i){var y=4+i*32,n=4/r[0];s+='<text x="2" y="'+(y+17)+'" font-size="'+(r[1].length>4?11:12.5)+'" font-weight="800" fill="#333">'+r[1]+'</text>';for(var k=0;k<n;k++){var w=r[0]*bw-2;s+='<rect x="'+(L0+k*r[0]*bw+1)+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="4" fill="'+(k%2?'#d9a869':'#b7804c')+'"/>';if(w>=30)s+='<text x="'+(L0+k*r[0]*bw+w/2+1)+'" y="'+(y+17)+'" text-anchor="middle" font-size="12" font-weight="800" fill="#111">'+(r[0]>=1?bt(r[0]).replace(' 拍','')+'拍':'')+'</text>';}});
  return s+'</svg>';}
var RNOTE='節奏樂器敲下去就是短音，音符的時值代表到下一個音之前隔多久。時間軸上方那一列的圓點，就是敲下去的那一下。';
function learnHTML(){
  var s='<div class="card"><h2>先認識時值</h2><p class="lede">時值，也就是這個音符佔幾拍。我們用「拍」來量。一小節有 4 拍，把它切成不同大小，就是不同的音符。</p>'+(isR()?'<p class="hint">'+RNOTE+'</p>':'')+''+wallSVG()+'<p class="note-small">每一列加起來都剛好 4 拍。例如 1 個全音符＝2 個二分音符＝4 個四分音符＝8 個八分音符＝16 個十六分音符。</p></div>';
  s+='<div class="card"><h2>一個一個聽</h2><p class="lede">按下去會聽到：這種音符一直重複，填滿一小節；旁邊有節拍聲陪你數。休止符是「一樣的時值，只是沒有聲音」。</p><div class="len-grid">';
  [4,2,1,0.5,0.25,3,1.5,0.75].forEach(function(d){
    var nt=[],c=0,reps=Math.floor(4/d+EPS),i;for(i=0;i<reps;i++){nt.push({d:d,rest:false,t:i*d});}var left=4-reps*d;
    var itemsN=nt.slice();if(left>EPS)itemsN.push({d:left,rest:true,t:reps*d});
    var itemsR=[{d:d,rest:true,t:0}];var repsR=nt.map(function(x){return {d:d,rest:true,t:x.t};});if(left>EPS)repsR.push({d:left,rest:true,t:reps*d});
    s+='<article class="len-card"><div class="len-head"><h3>'+nName(d,false)+'</h3><span class="beats">'+bt(d)+'</span></div>'+symSVG(d,'up')+
     '<div class="len-row">'+pbtn('L'+d+'n','聽音符','')+barSVG('Ln'+d,itemsN,'up',4,{label:nName(d,false)+'重複填滿一小節'})+'</div>'+
     '<div class="len-row">'+pbtn('L'+d+'r','聽休止符','alt')+barSVG('Lr'+d,repsR,'up',4,{label:nName(d,true)+'填滿一小節'})+'</div><p class="note-small">'+TIP[d]+'</p></article>';
    var mn={up:itemsN.filter(function(x){return !x.rest;}),low:[]};JOBS['L'+d+'n']={events:itemsN.filter(function(x){return !x.rest;}).map(function(x){return {t:x.t,d:x.d,v:'up'};}),total:4,svg:'Ln'+d};
    JOBS['L'+d+'r']={events:[],total:4,svg:'Lr'+d};});
  return s+'</div></div>';}
function twoHTML(){
  var list=exList(),T=ST.two;if(T.ex>=list.length)T.ex=0;var e=list[T.ex],m=mk(e.up,e.low);
  var show={up:T.view!=='low',low:T.view!=='up'};
  var s='<div class="card"><h2>雙聲部拆解</h2>'+(isR()?'<p class="hint">'+RNOTE+'</p>':'')+'<p class="lede">兩個聲部寫在同一行時，先看<b>符桿方向</b>：符桿向上是上聲部，符桿向下是下聲部。把它們拆開，各看各的拍數。</p>';
  s+='<div class="chips">'+list.map(function(x,i){return '<button class="'+(i===T.ex?'on':'')+'" data-act="ex" data-v="'+i+'">例 '+(i+1)+'</button>';}).join('')+'<button data-act="exrand">隨機一個</button></div>';
  s+='<div class="seg" style="margin-bottom:8px">'+[['up','只看上聲部'],['low','只看下聲部'],['both','一起看']].map(function(v){return '<button class="'+(T.view===v[0]?'on':'')+'" data-act="view" data-v="'+v[0]+'">'+v[1]+'</button>';}).join('')+'</div>';
  s+=legendHTML()+measureSVG(m,{id:'twoS',staff:true,timeline:true,show:show,beat:T.beat,label:'雙聲部：譜面與拍數時間軸'});
  reg('twoU',m,['up'],'twoS');reg('twoL',m,['low'],'twoS');reg('twoB',m,['up','low'],'twoS');
  s+='<div class="btns">'+pbtn('twoU','聽上聲部','up')+pbtn('twoL','聽下聲部','low')+pbtn('twoB','兩個一起聽','dark')+'</div>';
  s+='<p class="hint">'+(isR()&&e.hr?e.hr:e.h)+'</p>';
  s+='<h3 style="margin-top:14px">點一拍，看兩個聲部各在做什麼</h3><div class="beatpick">'+[1,2,3,4].map(function(k){return '<button class="'+(T.beat===k?'on':'')+'" data-act="beat" data-v="'+k+'">第 '+k+' 拍</button>';}).join('')+'</div><div class="explain">';
  ['up','low'].forEach(function(v){if(!show[v])return;s+='<div class="vrow '+v+'"><b class="'+v+'">'+VMARK[v]+' '+VN[v]+'</b>　'+beatText2(m[v],T.beat)+'</div>';});
  s+='</div><div class="sum">';['up','low'].forEach(function(v){if(show[v])s+='<div><b style="color:'+COL[v]+'">'+VN[v]+'</b>：'+sumText(m[v])+'</div>';});
  s+='</div></div>';return s;}
function pracHTML(){
  var P=ST.prac,s='<div class="card"><h2>練習</h2><p class="lede">想練幾題都可以。答完會立刻公布答案，答錯還能聽「你選的」和「正確的」比一比。</p>';
  s+='<div class="chips">'+[['all','全部混合'],['A','音符幾拍'],['B',isR()?'有沒有敲':'這一拍在做什麼'],['C','拍數加總']].map(function(t){return '<button class="'+(P.type===t[0]?'on':'')+'" data-act="ptype" data-v="'+t[0]+'">'+t[1]+'</button>';}).join('')+'</div>';
  s+='<div class="stats"><span>已答 '+P.n+' 題</span><span>第一次就答對 '+P.ok+' 題</span></div></div>';
  if(!P.q)P.q=genQ(P.type);
  s+='<div class="card"><div class="qhead"><span>第 '+(P.n+(P.firstPick===null?1:0))+' 題</span></div>'+qBody(P.q,P.pick,'p',P.firstPick,P.pick!==null);
  if(P.pick!==null){s+=fbHTML(P.q,P.pick,'pf',P.firstPick);var wrongNow=String(P.pick)!==String(P.q.correct);s+='<div class="btns">'+(wrongNow?'<button class="btn alt" data-act="retry">再試一次（不計分）</button>':'')+'<button class="btn dark" data-act="pnext">下一題 ▶</button></div>';}
  return s+'</div>';}
function quizHTML(){
  var Q=ST.quiz,s='';
  if(Q.state==='start'){return '<div class="card"><h2>測驗</h2><p class="lede">共 10 題：音符幾拍 5 題、'+(isR()?'有沒有敲':'這一拍在做什麼')+' 3 題、拍數加總 2 題。每題只有一次機會，答完會公布答案，也可以聽「你選的」和「正確的」比一比。最後會列出所有錯題。</p><div class="btns"><button class="btn" data-act="qstart">開始測驗</button></div></div>';}
  if(Q.state==='done'){var ok=0;Q.list.forEach(function(q,i){if(String(Q.ans[i])===String(q.correct))ok++;});
    s='<div class="card"><h2>測驗結果</h2><div class="score-big">'+ok+' / '+Q.list.length+'</div><p class="lede">'+(ok===10?'全對！很棒。':(ok>=7?'不錯，看看錯的題目再練一次。':'沒關係，從錯題比一比開始。'))+'</p>';
    var wr=Q.list.map(function(q,i){return i;}).filter(function(i){return String(Q.ans[i])!==String(Q.list[i].correct);});
    if(!wr.length)s+='<p>沒有錯題。</p>';else{s+='<h3>錯題（'+wr.length+' 題）</h3>';wr.forEach(function(i){var q=Q.list[i];s+='<div class="wrong-item"><div class="cmp-tag">第 '+(i+1)+' 題　'+q.prompt+'</div>'+fbHTML(q,Q.ans[i],'r'+i+'-',null).replace(/<p class="ft ng">答錯了<\/p>/,'<p class="ft ng">你選的：'+pickText(q,Q.ans[i])+'　正確：'+pickText(q,q.correct)+'</p>')+'</div>';});}
    return s+'<div class="btns"><button class="btn" data-act="qstart">再測一次</button></div></div>';}
  var q=Q.list[Q.i],locked=Q.pick!==null;
  s='<div class="card"><div class="qhead"><span>第 '+(Q.i+1)+' / '+Q.list.length+' 題</span></div><div class="bar-prog"><i style="width:'+(Q.i/Q.list.length*100)+'%"></i></div>'+qBody(q,Q.pick,'q',null,locked);
  if(locked){s+=fbHTML(q,Q.pick,'qf',null);s+='<div class="btns"><button class="btn dark" data-act="qnext">'+(Q.i+1<Q.list.length?'下一題 ▶':'看結果')+'</button></div>';}
  return s+'</div>';}
function genQuiz(){var l=[];for(var i=0;i<5;i++)l.push(genA());for(i=0;i<3;i++)l.push(genB());for(i=0;i<2;i++)l.push(genC());return shuffle(l);}

/* ---------- 設定與外框 ---------- */
function segHTML(k,opts){return '<div class="seg">'+opts.map(function(o){return '<button class="'+(String(S[k])===String(o[0])?'on':'')+'" data-act="set" data-k="'+k+'" data-v="'+o[0]+'">'+o[1]+'</button>';}).join('')+'</div>';}
function settingsHTML(){return '<div class="srow"><div class="slabel">速度（數字是每分鐘幾拍）</div>'+segHTML('bpm',[[60,'慢 60'],[80,'中 80'],[100,'快 100']])+'</div>'+
 '<div class="srow"><div class="slabel">節拍聲</div>'+segHTML('metro',[[true,'開'],[false,'關']])+'</div>'+
 '<div class="srow"><div class="slabel">播放前先數 4 下預備拍</div>'+segHTML('countIn',[[false,'不要'],[true,'要']])+'</div>'+
 '<div class="srow"><div class="slabel">圖上的數拍方式</div>'+segHTML('count',[['num','1 2 3 4'],['and','1 & 2 &'],['ea','1 e & a']])+'</div>'+
 '<div class="srow"><div class="slabel">練習和測驗要不要出現附點音符</div>'+segHTML('dotted',[[true,'要'],[false,'不要']])+'</div>'+
 '<div class="srow"><div class="slabel">練習和測驗要不要出現十六分音符</div>'+segHTML('sixteenth',[[true,'要'],[false,'不要']])+'</div>';}
function tabsHTML(){return [['learn','認識時值'],['two','雙聲部'],['practice','練習'],['quiz','測驗']].map(function(t){return '<button class="'+(ST.tab===t[0]?'on':'')+'" data-act="tab" data-v="'+t[0]+'">'+t[1]+'</button>';}).join('');}
var minH=0,lastTab=null;
function render(tabChanged,toCard){
  var y=window.scrollY,v=$('#view');Player.stop();JOBS={};
  var h;if(ST.tab==='learn')h=learnHTML();else if(ST.tab==='two')h=twoHTML();else if(ST.tab==='practice')h=pracHTML();else h=quizHTML();
  if(lastTab!==ST.tab){minH=0;v.style.minHeight='0px';}else minH=Math.max(minH,v.offsetHeight);lastTab=ST.tab;v.style.minHeight=minH+'px';
  v.innerHTML=h;$('#tabs').innerHTML=tabsHTML();
  var top=v.getBoundingClientRect().top+window.scrollY-70;if(toCard)window.scrollTo(0,Math.max(0,top));else if(tabChanged)window.scrollTo(0,Math.min(y,Math.max(0,top)));else window.scrollTo(0,y);
}
function renderSettings(){$('#settingsBody').innerHTML=settingsHTML();}
function instHTML(){return '<div class="inst-label">用哪一種樂器看？</div><div class="seg inst-seg">'+[['melody','旋律樂器'],['rhythm','節奏樂器']].map(function(o){return '<button class="'+(S.inst===o[0]?'on':'')+'" data-act="inst" data-v="'+o[0]+'" aria-pressed="'+(S.inst===o[0])+'">'+o[1]+'</button>';}).join('')+'</div><p class="inst-note">'+(isR()?'節奏樂器：所有音都是短促的敲擊聲，音符的時值代表到下一個音之前隔多久。':'旋律樂器：長音符會持續發聲，一直響到它的時值結束。')+'</p>';}
function renderInst(){$('#inst').innerHTML=instHTML();}

document.addEventListener('click',function(e){
  var p=e.target.closest('[data-play]');
  if(p){var k=p.getAttribute('data-play');if(Player.key===k){Player.stop();return;}var j=JOBS[k];if(j)Player.start(k,j);return;}
  var b=e.target.closest('[data-act]');if(!b)return;var a=b.getAttribute('data-act'),v=b.getAttribute('data-v');
  if(a==='tab'){ST.tab=v;render(true);return;}
  if(a==='inst'){if(S.inst===v)return;S.inst=v;saveS();ST.prac.q=null;ST.prac.pick=null;ST.prac.firstPick=null;if(ST.quiz.state==='run'||ST.quiz.state==='done')ST.quiz={state:'start',list:[],i:0,ans:[],pick:null};renderInst();render();return;}
  if(a==='set'){var k2=b.getAttribute('data-k');S[k2]=(v==='true')?true:(v==='false'?false:(k2==='bpm'?parseInt(v,10):v));saveS();renderSettings();render();return;}
  if(a==='ex'){ST.two.ex=parseInt(v,10);render();return;}
  if(a==='exrand'){ST.two.ex=ri(exList().length);render();return;}
  if(a==='view'){ST.two.view=v;render();return;}
  if(a==='beat'){ST.two.beat=parseInt(v,10);render();return;}
  if(a==='ptype'){ST.prac.type=v;ST.prac.q=null;ST.prac.pick=null;ST.prac.firstPick=null;render();return;}
  if(a==='pnext'){ST.prac.q=null;ST.prac.pick=null;ST.prac.firstPick=null;render(false,true);return;}
  if(a==='retry'){ST.prac.pick=null;render();return;}
  if(a==='qstart'){ST.quiz={state:'run',list:genQuiz(),i:0,ans:[],pick:null};render(false,true);return;}
  if(a==='qnext'){var Q=ST.quiz;Q.ans[Q.i]=Q.pick;Q.pick=null;Q.i++;if(Q.i>=Q.list.length)Q.state='done';render(false,true);return;}
  if(a==='ans'){
    if(ST.tab==='practice'){var P=ST.prac;if(P.pick!==null)return;P.pick=v;if(P.firstPick===null){P.firstPick=v;P.n++;if(String(v)===String(P.q.correct))P.ok++;}render();return;}
    if(ST.tab==='quiz'){var Qz=ST.quiz;if(Qz.pick!==null)return;Qz.pick=v;render();return;}
  }
});
renderSettings();renderInst();render(false);
})();
