// Show only the reader's kind of computer, and add Copy buttons. Without this script the page
// shows the instructions for every computer.
const root = document.documentElement;
const buttons = [...document.querySelectorAll('.picker button')];

function pick(os) {
  root.dataset.os = os;
  for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.os === os));
}
for (const b of buttons) b.addEventListener('click', () => pick(b.dataset.os));

const ua = navigator.userAgent;
pick(/Mac|iPhone|iPad/.test(ua) ? 'mac' : /Linux|CrOS/.test(ua) && !/Android/.test(ua) ? 'linux' : 'windows');
root.classList.add('js');

if (navigator.clipboard) {
  for (const box of document.querySelectorAll('.cmd')) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Copy';
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(box.querySelector('pre').textContent);
        b.textContent = 'Copied';
      } catch {
        b.textContent = 'Failed';
      }
      setTimeout(() => { b.textContent = 'Copy'; }, 2000);
    });
    box.append(b);
  }
}
