/*
 * Stands in the head of both start pages (vite.config.ts puts it there). For about a minute after an update some servers
 * still have the older version, and one of those answers with a start page where the new script or style file should be:
 * the page would stay blank or bare. So it loads itself again until everything is there: after 2, 4, 6, 8 and 10 seconds,
 * then every 10 seconds, 15 times at most.
 */
{
  let missing = false;
  addEventListener('error', (e) => { if (e.target.tagName === 'SCRIPT' && e.target.src.includes('/assets/')) missing = true; }, true);
  addEventListener('load', () => {
    // A style file that is none has no rules; the browser does not call that an error.
    for (const l of document.querySelectorAll('link[rel="stylesheet"][href^="/assets/"]')) if (!l.sheet || !l.sheet.cssRules.length) missing = true;
    let tries = 99;
    try {
      tries = missing ? Number(sessionStorage.getItem('tp_again')) + 1 : 0;
      if (tries) sessionStorage.setItem('tp_again', tries); else sessionStorage.removeItem('tp_again');
    } catch { /* storage is blocked: it cannot count, so it does not start */ }
    if (!missing) return;
    const more = tries <= 15;
    document.getElementById('root').hidden = more;
    document.body.insertAdjacentHTML('afterbegin', `<p role="status" style="margin: 0; padding: 12vh 24px; text-align: center; font: 600 20px/1.5 'IBM Plex Sans', system-ui, sans-serif; color: #6b7894">${more ? 'This page was just updated. One moment…' : 'This page could not be loaded completely. Please open it again in a few minutes.'}</p>`);
    if (more) setTimeout(() => location.reload(), Math.min(tries * 2, 10) * 1000);
  });
}
