"use strict";

/* NoMount Bypass WebUI
 * Manages /data/adb/nm_bypass/packages.txt and applies rules via the module's
 * own boot-completed.sh (add) and `nm rule del` (remove). Reuses upstream logic;
 * never duplicates the exposed-file scan. */

const MODULE_ID = "nm_bypass_for_bshield";
const MODDIR = `/data/adb/modules/${MODULE_ID}`;
const BOOT_SCRIPT = `${MODDIR}/boot-completed.sh`;
const CONFIG_DIR = "/data/adb/nm_bypass";
const CONFIG_FILE = `${CONFIG_DIR}/packages.txt`;
const NM_BIN = "/data/adb/modules/nomount/bin/nm";

// ---- KernelSU / APatch / MMRL WebUI bridge -------------------------------

function exec(command, options = {}) {
  return new Promise((resolve, reject) => {
    if (typeof ksu === "undefined" || !ksu.exec) {
      reject(new Error("WebUI API unavailable. Open this page from the KernelSU / APatch manager."));
      return;
    }
    const cb = `__cb_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    window[cb] = (errno, stdout, stderr) => {
      delete window[cb];
      resolve({ errno, stdout: stdout || "", stderr: stderr || "" });
    };
    try {
      ksu.exec(command, JSON.stringify(options), cb);
    } catch (e) {
      delete window[cb];
      reject(e);
    }
  });
}

function toast(msg) {
  try { if (typeof ksu !== "undefined" && ksu.toast) ksu.toast(msg); } catch (_) {}
}

const sq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`; // single-quote for shell

// Native package metadata (labels + system flag). Synchronous on `ksu`,
// supported by KernelSU / KernelSU Next / APatch / WebUI-X. Returns [] if absent.
function getPackagesInfo(names) {
  try {
    if (typeof ksu === "undefined" || !ksu.getPackagesInfo) return [];
    return JSON.parse(ksu.getPackagesInfo(JSON.stringify(names))) || [];
  } catch (_) { return []; }
}

function initialOf(app) {
  return ((app.label || app.pkg || "?").trim().charAt(0) || "?").toUpperCase();
}

// ---- State ---------------------------------------------------------------

const state = {
  apps: [],          // [{pkg, uid, system}]
  locked: new Set(), // upstream hard-coded packages (display only)
  saved: new Set(),  // packages.txt content at load time
  selected: new Set(),
};

const $ = (id) => document.getElementById(id);
const els = {};

// ---- Loading -------------------------------------------------------------

async function loadLocked() {
  state.locked = new Set();
  try {
    const { stdout } = await exec(`cat ${sq(BOOT_SCRIPT)}`);
    const m = stdout.match(/HIDE_FROM="([^"]*)"/);
    if (m) {
      m[1].split("\n").map((s) => s.trim())
        .filter((s) => s && !s.startsWith("#"))
        .forEach((p) => state.locked.add(p));
    }
  } catch (_) { /* display-only, ignore */ }
}

async function loadSaved() {
  state.saved = new Set();
  const { stdout } = await exec(`cat ${sq(CONFIG_FILE)} 2>/dev/null`);
  stdout.split("\n")
    .map((s) => s.replace(/#.*/, "").trim())
    .filter(Boolean)
    .forEach((p) => state.saved.add(p));
  state.selected = new Set(state.saved);
}

async function loadApps() {
  // package -> uid
  const uidRes = await exec(`cmd package list packages -U`);
  const uidMap = new Map();
  uidRes.stdout.split("\n").forEach((line) => {
    const m = line.match(/^package:(\S+)\s+uid:(\d+)/);
    if (m) uidMap.set(m[1], m[2]);
  });

  // third-party set, to flag system vs user
  const tpRes = await exec(`cmd package list packages -3`);
  const thirdParty = new Set();
  tpRes.stdout.split("\n").forEach((line) => {
    const m = line.match(/^package:(\S+)/);
    if (m) thirdParty.add(m[1]);
  });

  const apps = [];
  for (const [pkg, uid] of uidMap) {
    apps.push({ pkg, uid, system: !thirdParty.has(pkg), label: pkg });
  }
  // include saved packages that are no longer installed
  for (const pkg of state.saved) {
    if (!uidMap.has(pkg)) apps.push({ pkg, uid: null, system: false, missing: true, label: pkg });
  }

  // enrich with real labels + system flag via the manager API (batched; the
  // native call is synchronous, so yield between batches to keep UI painting)
  const byPkg = new Map(apps.map((a) => [a.pkg, a]));
  const names = apps.map((a) => a.pkg);
  for (let i = 0; i < names.length; i += 24) {
    await new Promise((r) => setTimeout(r, 0));
    for (const info of getPackagesInfo(names.slice(i, i + 24))) {
      if (!info || typeof info.packageName !== "string" || "error" in info) continue;
      const a = byPkg.get(info.packageName);
      if (!a) continue;
      if (info.appLabel) a.label = info.appLabel;
      if (typeof info.isSystem === "boolean") a.system = info.isSystem;
    }
  }

  apps.sort((a, b) => a.label.localeCompare(b.label));
  state.apps = apps;
}

// ---- Rendering -----------------------------------------------------------

function setStatus(text, cls) {
  els.status.textContent = text;
  els.status.className = "status" + (cls ? " " + cls : "");
}

function render() {
  const q = els.search.value.trim().toLowerCase();
  const showSystem = els.showSystem.checked;

  const rows = state.apps.filter((a) => {
    if (state.locked.has(a.pkg)) return false; // shown in a separate locked group
    if (!showSystem && a.system && !state.selected.has(a.pkg) && !a.missing) return false;
    if (q && !a.pkg.toLowerCase().includes(q) && !(a.label || "").toLowerCase().includes(q)) return false;
    return true;
  });

  // selected first, then by label
  rows.sort((a, b) => {
    const sa = state.selected.has(a.pkg), sb = state.selected.has(b.pkg);
    if (sa !== sb) return sa ? -1 : 1;
    return (a.label || a.pkg).localeCompare(b.label || b.pkg);
  });

  const frag = document.createDocumentFragment();

  // locked group (upstream defaults), only when not searching or matching query
  for (const pkg of state.locked) {
    if (q && !pkg.toLowerCase().includes(q)) continue;
    frag.appendChild(makeRow({ pkg }, true));
  }
  for (const a of rows) frag.appendChild(makeRow(a, false));

  els.list.replaceChildren(frag);
  els.empty.hidden = frag.childNodes.length > 0;
  updateSummary();
}

function makeRow(app, locked) {
  const li = document.createElement("li");
  li.className = "item" + (locked ? " locked selected" : (state.selected.has(app.pkg) ? " selected" : ""));

  const icon = document.createElement("img");
  icon.className = "icon";
  icon.alt = "";
  icon.loading = "lazy";
  icon.decoding = "async";
  icon.src = `ksu://icon/${app.pkg}`;
  icon.addEventListener("error", () => {
    const fb = document.createElement("div");
    fb.className = "icon";
    fb.textContent = initialOf(app);
    icon.replaceWith(fb);
  }, { once: true });

  const meta = document.createElement("div");
  meta.className = "meta";
  const label = document.createElement("div");
  label.className = "label";
  label.textContent = app.label || app.pkg;
  const sub = document.createElement("div");
  sub.className = (locked || app.missing) ? "badge" : "pkg";
  sub.textContent = locked ? "locked by module default" :
    app.missing ? `${app.pkg} · not installed` : app.pkg;
  meta.append(label, sub);

  const check = document.createElement("div");
  check.className = "check";

  li.append(icon, meta, check);
  if (!locked) {
    li.addEventListener("click", () => {
      if (state.selected.has(app.pkg)) state.selected.delete(app.pkg);
      else state.selected.add(app.pkg);
      li.classList.toggle("selected");
      updateSummary();
    });
  }
  return li;
}

function updateSummary() {
  const n = state.selected.size;
  els.summary.textContent = `${n} selected · ${state.locked.size} locked`;
  const changed = !sameSet(state.selected, state.saved);
  els.apply.disabled = !changed;
}

function sameSet(a, b) {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

// ---- Apply ---------------------------------------------------------------

async function apply() {
  els.apply.disabled = true;
  setStatus("Applying…");

  const uidOf = new Map(state.apps.filter((a) => a.uid).map((a) => [a.pkg, a.uid]));
  const removed = [...state.saved].filter((p) => !state.selected.has(p));

  try {
    // 1) remove rules for deselected apps, using nm's own rule list
    if (removed.length) {
      const { stdout } = await exec(`${sq(NM_BIN)} rule list --json 2>/dev/null`);
      let rules = [];
      try { rules = JSON.parse(stdout) || []; } catch (_) { rules = []; }
      for (const pkg of removed) {
        const uid = uidOf.get(pkg);
        if (!uid) continue;
        for (const r of rules) {
          if (String(r.uid) !== String(uid)) continue;
          // `virtual` is the path; `whiteout` may be a boolean flag or hold the path
          const vpath = r.virtual || (typeof r.whiteout === "string" ? r.whiteout : null);
          if (vpath) await exec(`${sq(NM_BIN)} rule del --uid ${sq(uid)} ${sq(vpath)}`);
        }
      }
    }

    // 2) write config (selected only; locked defaults stay in the script)
    const body = [...state.selected].sort().join("\n");
    await exec(`mkdir -p ${sq(CONFIG_DIR)} && cat > ${sq(CONFIG_FILE)} << 'NM_EOF'\n${body}\nNM_EOF`);

    // 3) re-add rules via the module's own logic
    const res = await exec(`sh ${sq(BOOT_SCRIPT)}`);
    if (res.errno !== 0) throw new Error(res.stderr || res.stdout || `exit ${res.errno}`);

    state.saved = new Set(state.selected);
    setStatus("Saved and applied.", "ok");
    toast("NoMount rules updated");
  } catch (e) {
    setStatus("Failed: " + (e.message || e), "warn");
    toast("Apply failed");
  } finally {
    updateSummary();
  }
}

// ---- Init ----------------------------------------------------------------

async function init() {
  Object.assign(els, {
    status: $("status"), search: $("search"), showSystem: $("show-system"),
    list: $("list"), empty: $("empty"), summary: $("summary"),
    apply: $("apply"), reload: $("reload"),
  });

  els.search.addEventListener("input", render);
  els.showSystem.addEventListener("change", render);
  els.apply.addEventListener("click", apply);
  els.reload.addEventListener("click", () => init());

  try {
    setStatus("Loading…");
    // nm present?
    const v = await exec(`${sq(NM_BIN)} version 2>/dev/null`);
    if (v.errno !== 0) {
      setStatus("NoMount not found — kernel is not patched or module missing.", "warn");
      return;
    }
    await loadLocked();
    await loadSaved();
    await loadApps();
    render();
    setStatus(`NoMount ${v.stdout.trim()} · ready`, "ok");
  } catch (e) {
    setStatus("Error: " + (e.message || e), "warn");
  }
}

document.addEventListener("DOMContentLoaded", init);
