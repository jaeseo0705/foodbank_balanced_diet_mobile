// Random Korean nutrition labels on a bag: rotation, perspective, curvature, type sizes, box heights, neighbouring
// panels, missing and misread text. It knows nothing about the parser, so it guards against fixes that suit one photo.
export function rng(seed){let s=seed>>>0||1;return()=>{s^=s<<13;s>>>=0;s^=s>>>17;s^=s<<5;s>>>=0;return s/4294967296}}
const DV={A002:2000,A003:324,A004:100,A005:54,A006:0,A007:15,A008:300,A009:55,D005:25};
export const NAME={A002:'나트륨',A003:'탄수화물',A004:'당류',A005:'지방',A006:'트랜스지방',A007:'포화지방',A008:'콜레스테롤',A009:'단백질',D005:'식이섬유'};
// Printed with their usual decimals; the percentages are the ones a real label would show for these amounts.
const MORE={C001:['비타민A',700,'μg',0,' RAE'],B005:['비타민B1',1.2,'mg',2],B006:['비타민B2',1.4,'mg',2],B007:['비타민B6',1.5,'mg',2],B008:['비타민B12',2.4,'μg',1],B009:['비타민C',100,'mg',0],C004:['비타민D',10,'μg',1],C007:['비타민E',11,'mg',1,' α-TE'],C016:['비타민K',70,'μg',0],B001:['나이아신',15,'mg',0,' NE'],B010:['엽산',400,'μg',0,' DFE'],B012:['판토텐산',5,'mg',1],B004:['바이오틴',30,'μg',0],F013:['칼슘',700,'mg',0],F012:['칼륨',3500,'mg',0],F002:['마그네슘',315,'mg',0],F007:['아연',8.5,'mg',1],F011:['철분',12,'mg',1],F001:['구리',0.8,'mg',2],F003:['망간',3,'mg',1],F009:['요오드',150,'μg',0],F006:['셀레늄',55,'μg',1],F014:['크롬',30,'μg',1],F004:['몰리브덴',25,'μg',1]};
for(const k in MORE)NAME[k]=MORE[k][0];
const JUNK=['직사광선을 피하여 보관하십시오','소비기한 : 별도 표기일까지','원재료명 및 함량','식품유형 캔디류','품목보고번호 20100358048','고객상담실 080-000-0000','제품명 고소한 과자','부정·불량식품 신고는 국번없이 1399','내용량 25g','포장재질 폴리에틸렌','대두, 밀, 우유 함유','제조원 주식회사 가나다'];
export function label(r,o={}){
 const pick=a=>a[Math.floor(r()*a.length)],U=(a,b)=>a+r()*(b-a);
 const c=Math.round(U(0,80)),sug=Math.round(c*r()),f=r()<.3?Math.round(U(0,9))/10*1:Math.round(U(0,40)),sat=f<2?Math.round(f*r()*10)/10:Math.round(f*r()*.6),p=Math.round(U(0,25)),na=r()<.15?0:Math.round(U(5,1200)/5)*5,ch=r()<.4?0:Math.round(U(5,120)/5)*5,tr=0;
 const V={A002:na,A003:c,A004:sug,A005:f,A006:tr,A007:sat,A008:ch,A009:p};let order=['A002','A003','A004','A005',...(r()<.6?['A006','A007']:['A007','A006']),'A008','A009'];
 if(r()<.2){V.D005=Math.min(c-sug,Math.round(U(0,8)));order.splice(3,0,'D005')}
 if(o.vitamins)for(const k of Object.keys(MORE))if(r()<.5){const[,dv,,d]=MORE[k];V[k]=+(dv*U(.07,1)).toFixed(d);order.push(k)}
 const kcal=Math.round(c*4+p*4+f*9),sum=c+p+f,per100=r()<.4&&sum<=100,pack=Math.round(per100?U(110,900):sum+U(5,400));
 const unit=k=>MORE[k]?.[2]??(k==='A002'||k==='A008'?'mg':'g'),txt=k=>`${V[k]}${r()<.5?' ':''}${unit(k)}${MORE[k]?.[4]??''}`,pct=k=>MORE[k]?`${Math.round(V[k]/MORE[k][1]*100)}%`:DV[k]?`${Math.round(V[k]/DV[k]*100)}${r()<.5?' ':''}%`:'';
 const L=[],h=U(.014,.028)*(o.vitamins?.6:1),pitch=h*U(1.25,2),cw=h*U(.55,.85);const w=t=>[...t].reduce((a,ch)=>a+(/[가-힣]/.test(ch)?1:.55),0)*cw;
 const W=o.layout==='grid'?U(.45,.7):o.layout==='columns'?U(.6,.85):U(.32,.6),x0=U(.05,.95-W),y0=U(.15,.45);const add=(t,x,y,hh=h,right)=>{const ww=w(t)*hh/h;L.push({t,x:right?x-ww:x,y,w:ww,h:hh})};
 const style=o.style??pick(['title+pack','title+pack','title-center','title-none','title-below']);
 const titleH=h*U(1.2,2.2);
 if(style!=='title-none')add('영양정보',style==='title-center'?x0+W*.38:x0,y0,titleH);
 const one=r()<.3; if(one)add(`총 내용량 ${pack} g ${per100?'100 g당 ':''}${kcal} kcal`,x0+W,y0,h,true);else{add(`총 내용량 ${pack} g`,x0+W,y0-h*.4,h,true);add(`${per100?'100 g당 ':''}${kcal} kcal`,x0+W,y0+h*.9,h*U(1,1.3),true)}
 let y=y0+titleH*1.2+pitch*.9;add(per100?'100 g당':'총 내용량당',x0,y);if(r()<.6)add('1일 영양성분 기준치에 대한 비율',x0+W,y,h*U(.8,1),true);else{add('1일 영양성분',x0+W,y-h*.5,h*.9,true);add('기준치에 대한 비율',x0+W,y+h*.6,h*.9,true)}
 const grid=o.layout==='grid';
 const ax=x0+W*U(.5,.72),indent=r()<.7?h*U(.5,1.2):0,merge=r(),near=r()<.2;
 const first=y+pitch*1.15;
 if(o.layout==='columns'){const half=Math.ceil(order.length/2),cw2=W*.86;[order.slice(0,half),order.slice(half)].forEach((part,c)=>part.forEach((k,i)=>{y=first+i*pitch;const X=x0+c*(cw2*.5+W*.07),nx=X+(['A004','A006','A007','D005'].includes(k)?indent:0),a=txt(k),q=pct(k),right=X+cw2*.5;add(NAME[k],nx,y);add(a,right-w('100%')-h*.5,y,h,true);if(q)add(q,right,y,h,true)}));y=first+(half-1)*pitch}
 else if(grid){const split=r()<.4;let i=0,row=0;while(i<order.length){const n=Math.min(order.length-i,r()<.5?3:2);y=first+row*pitch;const cellW=W*1.25/n;for(let q=0;q<n;q++,i++){const k=order[i],nx=x0+q*cellW+U(0,h*.5),a=txt(k),pc=pct(k);if(split){add(NAME[k],nx,y);const ax2=nx+w(NAME[k])+h*.5;add(a,ax2,y);if(pc)add(pc,ax2+w(a)+h*.4,y)}else add(`${NAME[k]} ${a}${pc?' '+pc:''}`,nx,y)}row++}}
 else order.forEach((k,i)=>{y=first+i*pitch;const nx=x0+(['A004','A006','A007','D005'].includes(k)?indent:0),a=txt(k),q=pct(k);
  if(near||merge<.12){ if(r()<.8||!near)add(`${NAME[k]} ${a}`,nx,y);else{add(NAME[k],nx,y);add(a,nx+w(NAME[k])+h*.6,y)} if(q)add(q,x0+W,y,h,true)}
  else if(merge<.25&&q){add(NAME[k],nx,y);add(`${a} ${q}`,ax,y,h,true)}
  else{add(NAME[k],nx,y,h*U(.95,1.1));add(a,ax,y,h,true);if(q)add(q,x0+W,y,h,true)}});
 y+=pitch*1.2;const foot='1일 영양성분 기준치에 대한 비율(%)은 2,000 kcal 기준이므로 개인의 필요 열량에 따라 다를 수 있습니다.';
 if(r()<.5){add(foot,x0,y,h*.6)}else{add(foot.slice(0,22),x0,y,h*.8);add(foot.slice(23,46),x0,y+pitch*.8,h*.8);add(foot.slice(46),x0,y+pitch*1.6,h*.8)}
 const side=r();if(side<.35&&x0>.2)for(let i=0,yy=y0-U(0,.05);yy<y+.05;yy+=h*U(1.2,1.9)){const t=pick(JUNK);L.push({t,x:x0-h*U(.3,1.2)-Math.min(w(t),x0*.9),y:yy,w:Math.min(w(t),x0*.9),h,own:U(-3,3)})}
 if(side>.65&&x0+W<.8)for(let yy=y0-U(0,.05);yy<y+.05;yy+=h*U(1.2,1.9)){const t=pick(JUNK);L.push({t,x:x0+W+h*U(.4,1.5),y:yy,w:Math.min(w(t),.95-x0-W),h,own:U(-3,3)})}
 const asp=pick([.75,1.333]),deg=(o.deg??U(-10,10)),th=Math.tan(deg*Math.PI/180)*asp,key=U(-.12,.12)*(o.warp??1),bow=U(-.06,.06)*(o.warp??1),inflate=U(0,.5),noise=h*.1;
 const cx=x0+W/2,cy=(y0+y)/2;const map=(x,y,own=0)=>{const dx=x-cx,dy=y-cy;return[x,y+dx*(th+Math.tan(own*Math.PI/180)*asp*0)+dx*dy*key*4+bow*4*dx*dx*(1+dy*2)]};
 const miss=o.miss??pick([0,0,.05,.12]),bad=o.bad??pick([0,0,.05,.1]);const out=[];
 for(const l of L){if(r()<miss)continue;const pts=[0,.25,.5,.75,1].map(k=>map(l.x+l.w*k,l.y)[1]);const lo=Math.min(...pts)-l.h/2,hi=Math.max(...pts)+l.h/2;let t=l.t;
  if(r()<bad){const q=r();if(/\d\s?g$/.test(t)&&q<.4)t=t.replace(/\s?g$/,q<.2?'9':'');else if(/mg$/.test(t)&&q<.15)t=t.replace('mg','');else if(/^[가-힣]+$/.test(t)){const i=Math.floor(r()*t.length);t=t.slice(0,i)+pick(['룹','회','스','물','러',''])+t.slice(i+1)}else if(/%$/.test(t)&&q<.5)t=t.replace('%','')
   else if(/μg/.test(t))t=t.replace('μg',pick(['ug','pg','mg','xg']));else if(/\d\.\d/.test(t)&&q<.7)t=t.replace('.','');else if(/B\d+$/.test(t))t=t.replace(/B\d+$/,pick(['B','B,','Bs']))}
  if(o.phrase&&/내용량/.test(t)&&r()<o.phrase){t=pick([x=>x.replace('총','충'),x=>x.replace('총','종'),x=>x.replace('량','랑'),x=>x.replace('내','네'),x=>x.replace('총 ','총'),x=>x.replace(/(\d) g/,'$1 9'),x=>x.replace(/(\d) g/,'$19')])(t)}
  if(!t.trim())continue;const extra=(hi-lo)*U(0,inflate*.5);out.push({text:t,confidence:.9,bounds:{x:l.x+U(-.002,.002),y:lo-extra/2+(r()-.5)*noise,width:l.w,height:hi-lo+extra}})}
 return{lines:out,truth:{A001:kcal,...V},order,pack,per100,info:{style,deg,per100,miss,bad,asp}}}
