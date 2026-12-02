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
