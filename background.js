// Lesezeichen-Nummern – Hintergrund-Skript
// Chrome erlaubt Erweiterungen nicht, die Darstellung der Lesezeichenleiste zu ändern.
// Deshalb wird die Nummer direkt in den Titel geschrieben ("1. Google") und beim
// Ausschalten wieder entfernt. Welche Lesezeichen von uns nummeriert wurden, merken
// wir uns, damit Titel, die schon von sich aus mit "1. " beginnen, unangetastet bleiben.

const DEFAULTS = {
  enabled: true,      // Nummerierung an/aus
  scope: "all"        // "all" = überall, "bar" = nur Lesezeichenleiste
};

const PREFIX_RE = /^\d+\.\s/;
const ROOT_IDS = new Set(["0"]); // Wurzel kann nicht umbenannt werden

let busy = false;      // verhindert Endlosschleifen durch eigene Änderungen
let timer = null;
let pendingRun = false;

async function getSettings() {
  const s = await chrome.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...s };
}

async function getNumbered() {
  const { numbered = {} } = await chrome.storage.local.get("numbered");
  return numbered;
}

function baseTitle(node, numbered) {
  const t = node.title || "";
  return numbered[node.id] ? t.replace(PREFIX_RE, "") : t;
}

async function apply() {
  if (busy) { pendingRun = true; return; }
  busy = true;
  try {
    const settings = await getSettings();
    const numbered = await getNumbered();
    const [root] = await chrome.bookmarks.getTree();
    const updates = [];
    const newNumbered = {};
    let counter = 0;

    const walk = (folder, active, depth) => {
      // depth 0 = Wurzel, 1 = Lesezeichenleiste/Weitere Lesezeichen, ab 2 = eigene Ordner
      for (const child of folder.children || []) {
        const isFolder = !child.url;
        // Top-Level-Ordner (Lesezeichenleiste, Weitere Lesezeichen, ...) nie umbenennen
        const isTopLevel = folder.id === "0";
        const base = baseTitle(child, numbered);
        let desired = base;

        // Nur Lesezeichen (keine Ordner) in Ordnern, fortlaufend über alle Ordner
        if (active && depth >= 2 && !isFolder) {
          counter++;
          desired = `${counter}. ${base}`;
          newNumbered[child.id] = true;
        }
        if (!isTopLevel && desired !== child.title) {
          updates.push({ id: child.id, title: desired });
        }
        if (isFolder) {
          const childActive = settings.enabled &&
            (settings.scope === "all" || (isTopLevel ? child.id === "1" : active));
          walk(child, childActive, depth + 1);
        }
      }
    };
    walk(root, false, 0);

    for (const u of updates) {
      try { await chrome.bookmarks.update(u.id, { title: u.title }); }
      catch (e) { console.warn("Konnte nicht umbenennen:", u, e); }
    }
    await chrome.storage.local.set({ numbered: newNumbered });
  } finally {
    // kurz warten, damit die onChanged-Events unserer eigenen Änderungen verpuffen
    setTimeout(() => {
      busy = false;
      if (pendingRun) { pendingRun = false; schedule(); }
    }, 400);
  }
}

function schedule() {
  if (busy) return; // eigene Änderungen ignorieren
  clearTimeout(timer);
  timer = setTimeout(apply, 300);
}

chrome.bookmarks.onCreated.addListener(schedule);
chrome.bookmarks.onRemoved.addListener(schedule);
chrome.bookmarks.onMoved.addListener(schedule);
chrome.bookmarks.onChanged.addListener(schedule);
chrome.bookmarks.onChildrenReordered.addListener(schedule);
chrome.bookmarks.onImportEnded.addListener(schedule);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync") schedule();
});

chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);

// Alle Lesezeichen (ohne Wurzel und Top-Level-Ordner) als flache Liste
async function allNodes() {
  const [root] = await chrome.bookmarks.getTree();
  const list = [];
  const walk = (n, depth) => {
    for (const c of n.children || []) {
      if (depth >= 1) list.push(c); // depth 0 = Lesezeichenleiste usw. – nie anfassen
      walk(c, depth + 1);
    }
  };
  walk(root, 0);
  return list;
}

// Prüfen, ob Nummern vorhanden sind
async function check() {
  const numbered = await getNumbered();
  const nodes = await allNodes();
  let ours = 0;
  const others = [];
  for (const n of nodes) {
    if (!PREFIX_RE.test(n.title || "")) continue;
    if (numbered[n.id]) ours++;
    else others.push(n.title);
  }
  return { ours, others };
}

// Nummern komplett entfernen. all=true entfernt auch Zahlen, die nicht von der
// Erweiterung stammen (z. B. nach einer Neuinstallation oder von Hand eingetippt).
async function removeNumbers(all) {
  await chrome.storage.sync.set({ enabled: false });
  while (busy) await new Promise((r) => setTimeout(r, 100));
  busy = true;
  clearTimeout(timer);
  try {
    const numbered = await getNumbered();
    let removed = 0;
    for (const n of await allNodes()) {
      const t = n.title || "";
      if (PREFIX_RE.test(t) && (numbered[n.id] || all)) {
        try {
          await chrome.bookmarks.update(n.id, { title: t.replace(PREFIX_RE, "") });
          removed++;
        } catch (e) { console.warn("Konnte nicht umbenennen:", n, e); }
      }
    }
    await chrome.storage.local.set({ numbered: {} });
    return removed;
  } finally {
    setTimeout(() => { busy = false; pendingRun = false; }, 400);
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === "refresh") {
    apply().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === "check") {
    check().then(sendResponse);
    return true;
  }
  if (msg.type === "remove") {
    removeNumbers(!!msg.all).then((removed) => sendResponse({ removed }));
    return true;
  }
});
