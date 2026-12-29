// Theme before first paint. Separate file (not inline) so a CSP can forbid inline scripts.
(function(){
  var t = localStorage.getItem('siemwp-theme');
  if (!t) { t = 'light'; localStorage.setItem('siemwp-theme', t); }
  document.documentElement.classList.remove('dark');
  if (t === 'dark') document.documentElement.classList.add('dark');
})();
