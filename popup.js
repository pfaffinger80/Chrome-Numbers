const DEFAULTS = { enabled: true, scope: "all" };
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

chrome.storage.sync.get(DEFAULTS).then((s) => {
  for (const key of ["enabled"]) {
    const el = $(key);
    el.checked = s[key];
    el.addEventListener("change", async () => {
      await chrome.storage.sync.set({ [key]: el.checked });
      await sleep(1200); // Hintergrund nummeriert neu
      runCheck();
    });
  }
  $("scope").value = s.scope;
  $("scope").addEventListener("change", async () => {
    await chrome.storage.sync.set({ scope: $("scope").value });
    await sleep(1200);
    runCheck();
  });
});

function escapeHtml(t) {
  const d = document.createElement("div");
  d.textContent = t;
  return d.innerHTML;
}

async function runCheck(prefix = "") {
  const { ours, others } = await chrome.runtime.sendMessage({ type: "check" });
  const st = $("status");
  let html = prefix;
  if (ours === 0 && others.length === 0) {
    html += "✓ Keine Nummern vorhanden.";
    st.className = "ok";
  } else {
    st.className = "";
    if (ours > 0) html += `<b>${ours}</b> Lesezeichen sind von der Erweiterung nummeriert.`;
    if (others.length > 0) {
      html += `${ours > 0 ? "<br>" : ""}<b>${others.length}</b> weitere Namen beginnen mit einer Zahl (nicht von der Erweiterung):`;
      html += "<ul id='others'>" + others.slice(0, 30).map((t) => `<li>${escapeHtml(t)}</li>`).join("") +
              (others.length > 30 ? "<li>…</li>" : "") + "</ul>";
    }
  }
  st.innerHTML = html;
  $("remove").classList.toggle("hidden", ours === 0);
  $("removeOthers").classList.toggle("hidden", others.length === 0);
}

$("check").addEventListener("click", () => runCheck());

$("refresh").addEventListener("click", async (e) => {
  e.target.textContent = "…";
  await chrome.runtime.sendMessage({ type: "refresh" });
  e.target.textContent = "Jetzt neu nummerieren";
  runCheck();
});

async function remove(all) {
  const { removed } = await chrome.runtime.sendMessage({ type: "remove", all });
  $("enabled").checked = false;
  await sleep(500);
  runCheck(`${removed} Nummer${removed === 1 ? "" : "n"} entfernt.<br>`);
}

$("remove").addEventListener("click", () => remove(false));
$("removeOthers").addEventListener("click", () => {
  if (confirm("Auch Zahlen am Anfang entfernen, die nicht von der Erweiterung stammen?\nBeispiel: „1. Liga Tabelle“ würde zu „Liga Tabelle“.")) remove(true);
});

runCheck();
