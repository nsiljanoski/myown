// Applied before anything is drawn; kept outside the encrypted data so the lock screen matches.
function setTheme(t){
  try{if(t)localStorage.setItem('mywealth.theme',t);else t=localStorage.getItem('mywealth.theme')}catch(e){}
  t=t||'dark';
  const light=t==='light'||(t==='auto'&&matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme=light?'light':'dark';
  return t;
}
setTheme();
