// Bedient das Gespräch im Verlauf in der Vorschau (dist/ui muss gebaut sein): umschalten, abschicken, nachziehen, lesen. Aufruf: node test/gespraech.mjs. ui-pruefung.mjs ruft dasselbe für die Ansicht „verlauf“ auf.
import { launch, serve, VIEWS } from './vorschau.mjs';

const TEXT = 'Blende quittierte  Meldungen\nnach der Schicht aus';
export async function gespraech(browser, url, melde) {
  const want = (name, ok, is = '') => { if (!ok) melde('fehler', `gespraech/${name}`, typeof is === 'string' ? is : JSON.stringify(is).slice(0, 900)); return ok; };
  /** scene wie in demo.ts, steps wie in vorschau.mjs */
  const open = async (scene, steps, f) => {
    const c = await browser.newContext({ locale: 'de-AT', viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }), p = await c.newPage(), errors = []; p.on('pageerror', (e) => errors.push(e.stack.slice(0, 900)));
    try { await p.goto(`${url}?theme=tag${scene ? '&chat=' + scene : ''}`); await p.waitForSelector('.dv-tab'); if (typeof steps === 'function') await steps(p); else await p.evaluate((l) => { for (const [f, ...a] of l) window.__werkbank[f](...a); }, steps); await f(p); want('fehler', !errors.length, [scene, ...errors]); } catch (e) { melde('fehler', 'gespraech/abbruch', `${scene || 'offen'}: ${e.message.split('\n')[0]}`); } finally { await c.close(); }
  };
  const box = '.composer textarea', sent = (p) => p.evaluate(() => window.__geschickt ?? []), draft = (p) => p.locator(box).inputValue(), key = (p) => p.keyboard.press('Control+Shift+L');
  const inTerm = (p) => p.evaluate(() => !!document.querySelector('.session-pane .term') && !document.querySelector('.reader') && !!document.activeElement?.closest('.term')), inField = (p) => p.evaluate(() => !document.querySelector('.session-pane .term') && document.activeElement?.matches('.composer textarea'));
  const start = [['openSession', 'demo-1']];

  await open('', start, async (p) => {
    await p.waitForSelector('.term .xterm'); await p.waitForFunction(() => document.activeElement?.closest('.term'));
    want('terminal-zuerst', await inTerm(p));
    await key(p); await p.waitForSelector(box); await p.waitForTimeout(100); want('taste-zum-verlauf', await inField(p));
    await key(p); await p.waitForSelector('.term .xterm'); await p.waitForTimeout(100); want('taste-zum-terminal', await inTerm(p));
    await p.locator('.view-seg button').last().click(); await p.waitForSelector('.turn.claude'); await p.waitForTimeout(100); want('knopf-zum-verlauf', await inField(p));
    want('knopf-gedrueckt', (await p.locator('.view-seg button').evaluateAll((l) => l.map((x) => x.ariaPressed))).join() === 'false,true');
    // Gemerkt: über einen anderen Tab und über einen Neustart der Oberfläche hinweg
    await p.evaluate(() => { window.__werkbank.openSession('demo-3'); window.__werkbank.openSession('demo-1'); }); await p.waitForTimeout(150); want('gemerkt', await inField(p));
    await p.reload(); await p.waitForSelector('.dv-tab'); await p.evaluate(() => window.__werkbank.openSession('demo-1')); await p.waitForSelector('.turn.claude'); want('gemerkt-nach-neustart', !await p.locator('.session-pane .term').count());

    // Zweimal dasselbe, dazwischen ein nervöses Enter: genau zwei gehen hinaus, und jede steht immer genau einmal da
    await p.evaluate(() => { for (const e of document.querySelectorAll('.reader-col > .turn')) e.dataset.alt = '1'; });
    await p.locator(box).fill(TEXT); await p.keyboard.press('Enter'); await p.keyboard.press('Enter'); want('feld-gleich-leer', await draft(p) === ''); want('gleich-zu-sehen', await p.locator('.waits').count() === 1);
    await p.locator(box).fill(TEXT); await p.keyboard.press('Enter');
    const seen = await p.evaluate(() => new Promise((ok) => {
      const flat = (e) => e.querySelector('p').textContent.replace(/\s/g, ''), out = [], end = Date.now() + 9000;
      const look = () => { const l = [...document.querySelectorAll('.reader-col > .turn.you')].filter((e) => flat(e) === 'BlendequittierteMeldungennachderSchichtaus'), w = l.filter((e) => e.classList.contains('waits')).length, s = `${l.length - w}+${w}`; if (out.at(-1) !== s) out.push(s); if (s === '2+0' || Date.now() > end) ok(out); else requestAnimationFrame(look); };
      look();
    }));
    want('zwei-gleiche', seen.join() === '0+2,1+1,2+0' || seen.join() === '0+2,2+0', seen); want('nie-doppelt', (await sent(p)).length === 2, await sent(p));
    want('nur-neues-gezeichnet', await p.evaluate(() => { const l = [...document.querySelectorAll('.reader-col > .turn')].map((e) => e.dataset.alt ?? ''); return l.slice(0, 4).join('') === '1111'; }));
    want('bleibt-unten', await p.evaluate(() => { const b = document.querySelector('.reader-scroll'); return b.scrollHeight - b.scrollTop - b.clientHeight < 5; }));

    // Weiter oben lesen und dabei Text markieren: Nichts springt, die Auswahl bleibt, und ein Hinweis sagt, dass unten etwas ist
    await p.locator(box).fill('Und noch die Tests'); await p.keyboard.press('Enter'); await p.waitForTimeout(100);
    const was = await p.evaluate(() => { const b = document.querySelector('.reader-scroll'); b.scrollTop = 120; const e = document.querySelector('.turn.claude .md p'); getSelection().selectAllChildren(e); window.__am = b.scrollTop; return getSelection().toString(); });
    await p.waitForSelector('.hop-new', { timeout: 9000 }); await p.waitForFunction(() => !document.querySelector('.waits'), null, { timeout: 9000 });
    const now = await p.evaluate(() => ({ top: document.querySelector('.reader-scroll').scrollTop - window.__am, text: getSelection().toString() })); want('springt-nicht', now.top === 0, now); want('auswahl-bleibt', now.text === was && was.length > 20, now);
    await p.waitForFunction(() => /Claude/.test(document.querySelector('.reader > .sr')?.textContent ?? ''), null, { timeout: 9000 });
    await p.locator('.hop-new').click(); await p.waitForTimeout(100); want('zum-neuen', !await p.locator('.hop-new').count());
    want('unten-angekommen', await p.evaluate(() => { const b = document.querySelector('.reader-scroll'); return b.scrollHeight - b.scrollTop - b.clientHeight < 5; }));

    // Subagents: gelesen wird erst beim Aufklappen, und die Zeile bleibt unter der Maus
    want('erst-beim-aufklappen', await p.evaluate(() => !window.__gelesen));
    const row = p.locator('.now .agent-row').first(), y = async () => (await row.boundingBox()).y, from = await y();
    await row.click(); await p.waitForSelector('.now .agent-thread .turn'); want('aufgeklappt', await row.getAttribute('aria-expanded') === 'true'); want('zeile-bleibt', Math.abs(await y() - from) < 2, [from, await y()]);
    want('auftrag-zu', await p.locator('.now .brief button').first().getAttribute('aria-expanded') === 'false');
    await p.locator('.now .agent-thread .older .btn').click(); await p.waitForFunction(() => document.querySelectorAll('.now .agent-thread .turn').length === 2); want('ein-auftrag', await p.locator('.now .agent-thread .brief').count() === 1);
    await p.waitForTimeout(3600); want('frueheres-bleibt', await p.locator('.now .agent-thread .turn').count() === 2 && await p.locator('.now .agent-thread .brief').count() === 1);
    await key(p); await p.waitForSelector('.term .xterm'); await key(p); await p.waitForSelector('.now .agent-thread .turn'); want('bleibt-offen', true);
    // Der Abspieler des Browsers hat eigene Knöpfe, und Tab führt durch sie hinaus
    await p.locator('.turn-play audio').first().focus(); for (let i = 0; i < 4 && await p.evaluate(() => document.activeElement?.tagName === 'AUDIO'); i++) await p.keyboard.press('Tab'); want('abspieler-ohne-falle', await p.evaluate(() => document.activeElement?.tagName === 'BUTTON'));
    // Ein Asset öffnet daneben, und der Verlauf bleibt stehen
    await p.locator('.turn-sheet button').first().click(); await p.waitForFunction(() => window.__werkbank.dock().groups.length === 2); await p.locator('.turn-sheet button').nth(1).click(); await p.waitForTimeout(200);
    want('daneben', await p.evaluate(() => { const d = window.__werkbank.dock(); return d.groups.length === 2 && !!document.querySelector('.reader')?.checkVisibility(); }));
    // Wer danach hier weitermacht, ist hier: mit der Maus, mit Tab und ohne Umweg über das Eingabefeld
    const front = () => p.evaluate(() => window.__werkbank.dock().activePanel?.id), thumb = async () => { await p.locator('.turn-sheet button').first().click(); await p.waitForFunction(() => window.__werkbank.dock().activePanel?.id.startsWith('a:')); };
    await p.locator(box).click(); want('klick-ins-feld', await front() === 's:demo-1' && await inField(p), await front());
    await thumb(); await p.keyboard.press('Tab'); want('tab-bleibt-hier', await front() === 's:demo-1' && !await inField(p) && await p.evaluate(() => !!document.activeElement?.closest('.reader')), await front());
    await thumb(); await key(p); await p.waitForTimeout(150); want('daneben-zuerst', await p.locator('.composer').count() === 1);
    await p.locator('.view-seg button').first().click(); await p.waitForSelector('.term .xterm'); await p.waitForTimeout(150); want('knopf-trotz-nachbar', await front() === 's:demo-1' && await inTerm(p), await front());
  });
  // Ruht die Sitzung schon wieder, liest niemand mehr nach: Ein Asset, das der Index erst später findet, muss trotzdem erscheinen
  await open('ruht', start, async (p) => {
    await p.waitForSelector('.term .xterm'); await key(p); await p.waitForSelector('.turn.claude');
    want('ruhende-arbeitet-nicht', !await p.locator('.reader .working').count() && /abgebrochen/.test(await p.locator('.now .agent-row').textContent()));
    await p.locator(box).fill('Zeichne die Halterung'); await p.keyboard.press('Enter'); await p.waitForFunction(() => /Mache ich/.test([...document.querySelectorAll('.reader-col > .turn.claude')].at(-1).textContent), null, { timeout: 9000 }); want('asset-noch-nicht', !await p.locator('.reader-col > .turn.claude').last().locator('.turn-sheet').count());
    want('asset-kommt-nach', await p.waitForFunction(() => /Skizze\.png/.test([...document.querySelectorAll('.reader-col > .turn.claude')].at(-1).querySelector('.turn-sheet')?.textContent ?? ''), null, { timeout: 5000 }).then(() => true, () => false));
  });
  await open('frage', start, async (p) => {
    await p.waitForSelector('.term .xterm'); await key(p); await p.waitForSelector('.asks'); await p.locator(box).fill('Nimm das zweite'); await p.keyboard.press('Enter'); await p.waitForTimeout(200);
    want('frage-schickt-nicht', !(await sent(p)).length); want('frage-entwurf', await draft(p) === 'Nimm das zweite');
    await p.locator('.asks .btn').click(); await p.waitForSelector('.term .xterm'); await key(p); await p.waitForSelector(box); want('frage-entwurf-bleibt', await draft(p) === 'Nimm das zweite');
  });
  await open('rennen', VIEWS.verlauf, async (p) => {
    await p.waitForSelector('.turn.claude'); await p.locator(box).fill('Erst das'); await p.keyboard.press('Enter'); await p.locator(box).fill('Dann das'); await p.keyboard.press('Enter'); await p.locator(box).fill('Und hier tippe ich noch'); await p.waitForSelector('.asks');
    want('rennen-entwurf', await draft(p) === 'Erst das\nDann das\nUnd hier tippe ich noch', await draft(p)); want('rennen-nichts-wartet', !await p.locator('.waits').count()); want('rennen-einmal', (await sent(p)).length === 1, await sent(p));
  });
  await open('eingefuegt', VIEWS.verlauf, async (p) => {
    await p.waitForSelector('.turn.claude'); await p.locator(box).fill('Steht nur da'); await p.keyboard.press('Enter'); await p.waitForSelector('.waits.stuck'); await p.waitForTimeout(200);
    want('eingefuegt', await p.locator('.waits').count() === 1 && await draft(p) === ''); await p.locator('.waits .btn').click(); await p.waitForSelector('.term .xterm'); want('eingefuegt-terminal', await p.locator('.session-pane .term').count() === 1);
  });
  await open('abriss', VIEWS.verlaufFern, async (p) => {
    await p.waitForSelector('.turn.claude'); await p.locator(box).fill('Wo bin ich'); await p.keyboard.press('Enter'); await p.waitForSelector('.waits.stuck'); await p.waitForTimeout(800); want('abriss-nicht-noch-einmal', (await sent(p)).length === 1);
    await p.reload(); await p.waitForSelector('.dv-tab'); await VIEWS.verlaufFern(p); await p.waitForSelector('.waits.stuck'); await p.locator('.waits .btn').last().click(); want('abriss-zurueck', await draft(p) === 'Wo bin ich' && !await p.locator('.waits').count());
  });
  await open('alt', VIEWS.verlaufFern, async (p) => {
    await p.waitForSelector('.turn.claude'); want('alt-kein-aufklappen', !await p.locator('button.agent-row').count() && await p.locator('.agent-row').count() > 0);
    await p.locator(box).fill('Von Hand'); await p.keyboard.press('Enter'); await p.waitForSelector('.term .xterm'); await p.waitForTimeout(100); want('alt-nur-eingefuegt', !(await sent(p)).length && (await p.evaluate(() => (window.__getippt ?? []).join(''))).replace(/\x1b\[20[01]~/g, '').includes('Von Hand'));
  });
}
if (process.argv[1] === import.meta.filename) {
  const s = await serve(), b = await launch(); let bad = 0;
  await gespraech(b, s.url, (_stufe, name, is) => { bad++; console.log('FEHLER', name, is); });
  await b.close(); s.close(); console.log(bad ? `${bad} Fehler` : 'Gespräch: alles in Ordnung'); process.exit(bad ? 1 : 0);
}
