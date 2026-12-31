// Runs on the generated showcase pages: says when 3D cannot be drawn, and opens the graph editor on narrow screens.
function notice(text: string, action?: string) {
  document.querySelector('.ps-notice')?.remove();
  const box = document.createElement('section');
  box.className = 'ps-notice';
  box.setAttribute('role', 'alert');
  const message = document.createElement('p');
  message.textContent = text;
  const actions = document.createElement('div');
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = action;
    button.addEventListener('click', () => location.reload());
    actions.append(button);
  }
  const back = document.createElement('a');
  back.href = '../';
  back.textContent = 'Back to Procgen Studio';
  actions.append(back);
  box.append(message, actions);
  document.body.append(box);
}

function canDraw() {
  const context = document.createElement('canvas').getContext('webgl2');
  context?.getExtension('WEBGL_lose_context')?.loseContext();
  return Boolean(context);
}

const noWebgl = 'This browser cannot draw the 3D view: WebGL 2 is missing or switched off. Turn on hardware acceleration in the browser settings, or open this page in another browser.';

if (document.querySelector('canvas, #viewport')) {
  if (!canDraw()) notice(noWebgl);
  // These events do not bubble, but they can be captured.
  document.addEventListener('webglcontextlost', () => notice('The browser stopped drawing the 3D view, usually because the device ran short of graphics memory.', 'Reload the view'), true);
  document.addEventListener('webglcontextrestored', () => document.querySelector('.ps-notice')?.remove(), true);
}

document.querySelector('#ps-show-editor')?.addEventListener('click', () => document.body.classList.add('ps-show-editor'));

// The editor places its panels from the top of the window, so it has to know how much of that the bar takes.
const bar = document.querySelector<HTMLElement>('.ps-workflow .ps-bar');
if (bar) new ResizeObserver(() => document.body.style.setProperty('--page-bar', bar.offsetHeight + 'px')).observe(bar);
