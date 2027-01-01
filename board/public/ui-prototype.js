// [A device keeps the prototypes of active tasks](../../docs/adr/2026-12-25-1310-a-device-keeps-the-prototypes-of-active-tasks.md)
// A prototype opened from what the device keeps of it (ui-enums.js KEPT, board/prototype-pack.mjs packOf), with nothing
// asked of the host: the viewer and its stage (prototype.html, prototype-stage.html) as whole pages, every script and
// style written into them, each the document of a frame's srcdoc. The viewer runs as the board's own page, as it does
// from the host. The stage has the sandbox it has from the host, so it could load none of this by itself.
// Needs ui.js.
(function () {
  // A script's text inside a page: neither ends the script nor starts a comment that would hide its end.
  const inScript = (text) => text.replace(/<\/(?=script)/gi, '<\\/').replace(/<!--/g, '<\\!--');
  const script = (text) => `<script>${inScript(text)}</script>`;
  const json = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

  // What every kept prototype's pages are made of beside its own files: the two templates, the scripts they name and the
  // app's scripts and stylesheet, those this page runs (hub/bundle.mjs linkBundles). The hub serves each and the worker
  // keeps them, as it does the app's.
  const APP = '/_hub/app/';
  const OWN_SCRIPTS = ['prototype-switcher.js', 'prototype-kit.js', 'prototype-kit-old.js', 'pull-relay.js'];
  async function loadParts() {
    const link = (selector, attr) => document.querySelector(selector)?.getAttribute(attr);
    const urls = [link(`link[href^="${APP}bundle.css"]`, 'href'), link(`script[src^="${APP}bundle.js"]`, 'src'), link('#lateScripts', 'src')];
    if (!urls.every(Boolean)) throw new Error('This page has no bundles');
    const text = async (url) => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${url} ${r.status}`);
      return r.text();
    };
    const [style, app, late, viewer, stage, ...own] = await Promise.all([...urls, ...['prototype.html', 'prototype-stage.html', ...OWN_SCRIPTS].map((f) => APP + f)].map(text));
    return { style, app: [app, late], viewer, stage, own: Object.fromEntries(OWN_SCRIPTS.map((f, i) => [f, own[i]])) };
  }
  /** @type {Promise<any> | null} */
  let parts = null;
  // → a promise of the parts, shared until a load fails.
  const prototypeParts = () => (parts ||= loadParts().catch((e) => { parts = null; throw e; }));

  // template with its {{slots}} filled, the scripts it names written in, and base as what its relative links go by, in
  // one pass, so nothing put in is read as a slot.
  const pageOf = (template, base, own, fill) => template.replace(/<head>|<script src="([\w-]+\.js)"><\/script>|\{\{(\w+)\}\}/g, (_, file, slot) => (
    file ? script(own[file]) : slot ? fill[slot] : `<head>\n<base href="${globalThis.BoardUI.esc(base)}">`));

  // The viewer of topic's pack for a frame: {html, page}, html its srcdoc and page what the frame carries as keptPage,
  // which the viewer's scripts read: {url, stage(option)}, url the address it stands for, which they change as they
  // would the page's own, and stage the srcdoc of the stage's frame, starting at option. site: the board's URL.
  function keptViewer({ style, app, viewer, stage, own }, { topic, pack, url, site }) {
    const { esc } = globalThis.BoardUI;
    const data = { topic, title: pack.title, options: pack.options, design: pack.design };
    // data-app: prototype-kit.js phoneFit reads an option's own rules, not the app's.
    const common = { appStyles: `<style data-app>${style}</style>` };
    const scripts = app.map(script).join('\n');
    // As board/prototype-page.mjs plainStage, withoutLook and stageScripts.
    const plain = pack.scripts === 'none' && !pack.styles;
    const stageTemplate = plain ? stage.replace(/<!--board look-->[\s\S]*?<!--\/board look-->\n/g, '') : stage;
    const look = plain ? { appStyles: '', toastClass: '' } : { ...common, toastClass: ' class="toast"' };
    const stageScripts = pack.scripts === 'none' ? '' : pack.scripts ? scripts : `${scripts}\n${script(own['prototype-kit-old.js'])}`;
    const imports = Object.fromEntries(Object.entries(pack.files).map(([name, source]) => [name, `data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`]));
    return {
      html: pageOf(viewer, site, own, { ...common, prototypeTitle: esc(`${pack.title} · prototype`), prototypeHeader: '', prototypeData: json(data),
        appScripts: `${scripts}\n${script(`ClaudeSite = ClaudeSite.site(${json(site)});`)}` }),
      page: {
        url,
        stage: (option) => pageOf(stageTemplate, site, own, { ...look, stageKind: 'framed', prototypeTitle: esc(`${pack.title} · stage`), prototypeData: json({ ...data, option }),
          appScripts: `<script type="importmap">${json({ imports })}</script>\n${stageScripts}` }),
      },
    };
  }

  Object.assign(globalThis.BoardUI, { prototypeParts, keptViewer });
})();
