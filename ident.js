/* MOZERKI logo ident: the star orbits the logo and lands as the dot of the I. Plays once per session. */
(function(){
  var svg=document.getElementById('ident-svg');if(!svg)return;
  var NS='http://www.w3.org/2000/svg',star=svg.getElementById?svg.getElementById('star'):document.getElementById('star'),
      orbit=document.getElementById('orbit'),swoosh=document.getElementById('swoosh'),
      tg=document.getElementById('trail-glow'),tc=document.getElementById('trail-core'),
      stage=svg.closest('.ident'),btn=document.getElementById('ident-replay');
  var START={x:974.5,y:188,s:1},END={x:1169,y:246,s:.5},DUR=4400,HOLD=900,N=30,raf,seen=false;
  try{seen=sessionStorage.getItem('mozerki-ident')==='1'}catch(e){}
  var reduce=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  var len=orbit.getTotalLength(),segs=[];
  for(var i=0;i<N;i++){[tg,tc].forEach(function(g,k){var l=document.createElementNS(NS,'line');g.appendChild(l);if(k===0)segs.push([l])
    else segs[i].push(l)})}
  function ease(t){return t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2}
  function place(x,y,s,r){star.setAttribute('transform','translate('+x+' '+y+') rotate('+r+') scale('+s+')')}
  function clearTrail(){segs.forEach(function(p){p.forEach(function(l){l.setAttribute('stroke-opacity',0)})})}
  function final(){cancelAnimationFrame(raf);place(END.x,END.y,END.s,0);clearTrail();star.classList.remove('flying');swoosh.classList.add('settled');if(stage)stage.classList.add('done')}
  function start(){swoosh.classList.remove('settled');if(stage)stage.classList.remove('done');place(START.x,START.y,START.s,0);clearTrail();star.classList.add('flying')}
  function play(){
    start();var hist=[],t0=null;
    function frame(ts){
      if(t0===null)t0=ts;var el=ts-t0-HOLD;
      if(el<0){raf=requestAnimationFrame(frame);return}
      var t=Math.min(el/DUR,1),p=ease(t),pt=orbit.getPointAtLength(p*len);
      var s=t<.75?1:1+(END.s-1)*ease((t-.75)/.25);
      var r=720*p,x=pt.x,y=pt.y;
      place(x,y,s,r);hist.unshift({x:x,y:y});if(hist.length>N+1)hist.pop();
      var fade=1-Math.max(0,(t-.8)/.2);
      for(var i=0;i<N;i++){var a=hist[i],b=hist[i+1],q=segs[i];
        if(!a||!b){q.forEach(function(l){l.setAttribute('stroke-opacity',0)});continue}
        var f=(1-i/N),w=(2+9*f*f)*(.4+.6*s);
        q.forEach(function(l,j){l.setAttribute('x1',a.x);l.setAttribute('y1',a.y);l.setAttribute('x2',b.x);l.setAttribute('y2',b.y);
          l.setAttribute('stroke-width',j?w*.35:w*1.6);l.setAttribute('stroke-opacity',(j?.85:.6)*f*f*fade)})}
      if(t<1){raf=requestAnimationFrame(frame)}else{final();try{sessionStorage.setItem('mozerki-ident','1')}catch(e){}}
    }
    raf=requestAnimationFrame(frame);
  }
  if(reduce||seen){final()}else{start();play()}
  if(btn)btn.addEventListener('click',function(){cancelAnimationFrame(raf);play()});
  document.addEventListener('visibilitychange',function(){});
})();
