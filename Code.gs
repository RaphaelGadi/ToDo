/** @OnlyCurrentDoc */
// ToDo – Schnittstelle für die ToDo-App
//
// Einmalig: oben die Funktion "einrichten" auswählen und auf "Ausführen" klicken.
// Passwort: Skripteigenschaft CODE (fehlt sie, legt "einrichten" eine an und zeigt sie im Protokoll).
// Passwort weitergegeben oder verloren? Funktion "neuerZugangscode" ausführen.
//
// Blätter: Daten – alle Aufgaben; Sicherung … – tägliche Kopie (ausgeblendet), die letzten 60

function einrichten() {
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty("CODE")) p.setProperty("CODE", neuerCode_());
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === "taeglicheSicherung") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("taeglicheSicherung").timeBased().everyDays(1).atHour(4).create();
  taeglicheSicherung();
  console.log("Fertig eingerichtet. Zugangscode für die App: " + p.getProperty("CODE"));
}

function neuerZugangscode() {
  const code = neuerCode_();
  PropertiesService.getScriptProperties().setProperty("CODE", code);
  console.log("Neuer Zugangscode: " + code + "  (der alte gilt ab sofort nicht mehr)");
}

function taeglicheSicherung() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const name = "Sicherung " + Utilities.formatDate(new Date(), "Europe/Vienna", "yyyy-MM-dd");
    const alt = ss.getSheetByName(name);
    if (alt) ss.deleteSheet(alt);
    daten_().copyTo(ss).setName(name).hideSheet();
    ss.getSheets()
      .filter(s => /^Sicherung \d{4}-\d\d-\d\d$/.test(s.getName()))
      .sort((a, b) => a.getName() < b.getName() ? 1 : -1)
      .slice(60)
      .forEach(s => ss.deleteSheet(s));
  } finally {
    lock.releaseLock();
  }
}

function neuerCode_() {
  const z = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const zeichen = () => z.charAt((Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Math.random() + Date.now())[0] & 255) % z.length);
  return [0, 1, 2, 3].map(() => [0, 1, 2, 3].map(zeichen).join("")).join("-");
}

function codeOk_(k) {
  const soll = PropertiesService.getScriptProperties().getProperty("CODE");
  if (!soll || typeof k !== "string" || k.length !== soll.length) return false;
  let d = 0;
  for (let i = 0; i < soll.length; i++) d |= soll.charCodeAt(i) ^ k.charCodeAt(i);
  return d === 0;
}

function daten_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName("Daten") || ss.insertSheet("Daten");
}

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, err: "json" }); }
  if (!codeOk_(body && body.code)) {
    Utilities.sleep(1500);
    return out({ ok: false, err: "code" });
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = daten_();
    const rows = sh.getLastRow() ? sh.getRange(1, 1, sh.getLastRow(), 3).getValues() : [];
    const at = {};
    rows.forEach((r, i) => at[r[0]] = i);
    let changed = false;
    (body.docs || []).forEach(d => {
      if (!d || !/^[a-z0-9][a-z0-9.\-]*$/.test(d.id)) return;
      const i = at[d.id];
      if (i !== undefined && Number(rows[i][1]) >= d.u) return; // neuerer Stand gewinnt
      const row = [d.id, d.u, JSON.stringify(d)];
      if (i === undefined) at[d.id] = rows.push(row) - 1; else rows[i] = row;
      changed = true;
    });
    if (changed) sh.getRange(1, 1, rows.length, 3).setNumberFormat("@").setValues(rows);
    return out({ ok: true, docs: rows.map(r => JSON.parse(r[2])) });
  } finally {
    lock.releaseLock();
  }
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
