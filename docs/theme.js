// Same rule as the app: Festive from 1 December to 6 January.
var d = new Date();
if (d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6)) {
  document.documentElement.dataset.theme = 'festive';
  document.querySelector('link[rel="icon"]').href = 'img/icon-festive.svg';
}
