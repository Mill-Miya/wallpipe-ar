const app = document.getElementById('app');
const panel = document.getElementById('panel');
const disclosure = document.getElementById('collapse');

function setPanelOpen(open) {
  panel.hidden = !open;
  disclosure.setAttribute('aria-expanded', String(open));
}


const consoleBox = document.getElementById('operationConsole');
const hideConsole = document.getElementById('hideConsole');
const showConsole = document.getElementById('showConsole');
function setObservation(on) {
  app.dataset.observe = String(on);
  consoleBox.hidden = on;
  showConsole.hidden = !on;
  if (on) setPanelOpen(false);
}
function syncObservation() {
  const placed = app.dataset.phase === 'placed';
  hideConsole.hidden = !placed;
  if (!placed && app.dataset.observe === 'true') setObservation(false);
}
hideConsole.addEventListener('click', () => {
  if (app.dataset.phase !== 'placed') return;
  setObservation(true); showConsole.focus({preventScroll:true});
});
showConsole.addEventListener('click', () => {
  setObservation(false); hideConsole.focus({preventScroll:true});
});
new MutationObserver(syncObservation).observe(app,{attributes:true,attributeFilter:['data-phase']});
syncObservation();

disclosure.addEventListener('click', () => setPanelOpen(panel.hidden));
app.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !panel.hidden) {
    setPanelOpen(false);
    disclosure.focus();
  }
});

function fitPanelHeight() {
  const workspace = document.querySelector('.workspace');
  const styles = getComputedStyle(workspace);
  const available = innerHeight - document.querySelector('.topbar').getBoundingClientRect().height -
    document.querySelector('.dock').getBoundingClientRect().height -
    parseFloat(styles.paddingTop) - parseFloat(styles.paddingBottom) - 8;
  const limit = Math.min(420, innerHeight * (innerWidth <= 600 ? .43 : .56));
  panel.style.setProperty('--panel-space', Math.max(44, Math.min(limit, available)) + 'px');
}
const dockObserver = new ResizeObserver(fitPanelHeight);
dockObserver.observe(document.querySelector('.dock'));
dockObserver.observe(document.querySelector('.topbar'));
window.addEventListener('resize', fitPanelHeight);

async function loadAR() {
  try {
    window.WallPipeDesktopPreview = document.documentElement.dataset.preview==='true' ||
      (!/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) &&
      !(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
    if (!window.WallPipeDesktopPreview) {
      // Keep the camera engine and SLAM download out of 3D-only previews.
      for (const source of document.getElementById('xrDependencies').content.querySelectorAll('script')) {
        const script = document.createElement('script');
        for (const attr of source.attributes) script.setAttribute(attr.name, attr.value);
        document.head.appendChild(script);
      }
    }
    window.THREE = await import('three');
    [window.WallPipeValveAssets, window.WallPipePipeAssets] = await Promise.all([
      import('./valve-assets.js?rev=quality1'),
      import('./pipe-assets.js?rev=quality1')
    ]);
    await import('./ar-hand.js?rev=stable2');
  } catch (error) {
    app.dataset.phase = 'error';
    document.getElementById('status').dataset.status = 'error';
    document.getElementById('statusText').textContent = 'ARを読み込めませんでした';
    document.getElementById('info').textContent = '通信を確認して再試行するか、3Dプレビューをご覧ください。';
    const retry = document.getElementById('quickAction');
    retry.textContent = 'ページを再読み込み';
    retry.hidden = false;
    retry.disabled = false;
    retry.addEventListener('click', () => window.location.reload());
    console.error(error);
  }
}

loadAR();
