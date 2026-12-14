// 24-unit stroke icons. Labels are on the parent controls.
const paths = {
  volume:'M3 9h4l5-4v14l-5-4H3z M16 8q4 4 0 8 M19 5q7 7 0 14',
  muted:'M3 9h4l5-4v14l-5-4H3z M16 10l5 5m0-5-5 5',
  expand:'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  settings:'M9.4 4.2 10 2h4l.6 2.2 2.1.9 2-1.1 2.7 3-1.1 2 .9 2 .8.3v2l-1 .3-.8 2 1.1 2-2.8 2.7-2-1-2 .8L14 22h-4l-.6-2-2.2-.9-2 1L2.5 17l1-2-.7-2-1-.3v-2l1-.3.8-2-1-2 2.8-2.7 2 1.2z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
  pin:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6l4 2',
  cloud:'M6 18a4.6 4.6 0 0 1-.2-9.2 6.5 6.5 0 0 1 12.6 1.5A3.9 3.9 0 0 1 18 18Z',
  down:'M7 10l5 5 5-5',left:'M14.5 6l-6 6 6 6',right:'M9.5 6l6 6-6 6',arrow:'M3 12h17m-7-7 7 7-7 7',
  keyboard:'M2 5h20v14H2z M5 9h.5m3 0H9m3 0h.5m3 0h.5m3 0h.2 M5 12h.5m3 0H9m3 0h.5m3 0h.5m3 0h.2 M8 15h8',
  rotate:'M6 9c-7 2-6 8 6 8 12 0 14-6 6-8 M9 14l3 3-3 3 M12 3v8m-3-5 3-3 3 3',
  close:'M6 6l12 12M18 6 6 18',pause:'M8 5v14M16 5v14',camera:'M2 7h5l1.5-3h7L17 7h5v13H2z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  hud:'M2 7V4h5m10 0h5v3m0 10v3h-5M7 20H2v-3 M3 12h6l3 3 3-3h6',
  map:'M2 5l7-2 6 2 7-2v16l-7 2-6-2-7 2z M9 3v16m6-14v16',
  check:'M4 12l5 5L20 6'
};
export const icon = name => '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[name]+'"/></svg>';
export function drawIcons() {
  for (const node of document.querySelectorAll('[data-icon]')) {
    node.innerHTML = icon(node.dataset.icon);
    if(node.title) node.setAttribute('aria-label',node.title);
  }
}
