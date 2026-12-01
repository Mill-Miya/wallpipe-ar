const app = document.getElementById('app');
const panel = document.getElementById('panel');
const disclosure = document.getElementById('collapse');

function setPanelOpen(open) {
  panel.hidden = !open;
  disclosure.setAttribute('aria-expanded', String(open));
}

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
      import('../js/valve-assets.js?rev=quality1'),
      import('../js/pipe-assets.js?rev=quality1')
    ]);
    if(!window.WallPipeDesktopPreview&&new URLSearchParams(location.search).get('spatialDebug')==='1'){
      const {createSpatialDebug}=await import('./spatial-debug.js?rev=spatial8');
      window.WallPipeSpatialDebug=createSpatialDebug();
    }
    await import('./ar-hand.js?rev=spatial8');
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
