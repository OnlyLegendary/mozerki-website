(function(){
  function updateHeaderLogo(){document.body.classList.toggle('has-scrolled',window.scrollY>24)}
  updateHeaderLogo();
  window.addEventListener('scroll',updateHeaderLogo,{passive:true});
  var b=document.querySelector('.menu'),n=document.getElementById('site-nav');
  if(!b||!n){var y=document.getElementById('year');if(y)y.textContent=new Date().getFullYear();return;}
  b.addEventListener('click',function(){var o=n.classList.toggle('open');b.setAttribute('aria-expanded',o)});
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&n.classList.contains('open')){n.classList.remove('open');b.setAttribute('aria-expanded','false');b.focus()}});
  n.addEventListener('click',function(e){if(e.target.tagName==='A'){n.classList.remove('open');b.setAttribute('aria-expanded','false')}});
  var y=document.getElementById('year');if(y)y.textContent=new Date().getFullYear();
})();
