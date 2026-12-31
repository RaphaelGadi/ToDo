/** @OnlyCurrentDoc */
// ToDo – Schnittstelle für die ToDo-App
//
// Einmalig: oben die Funktion "einrichten" auswählen und auf "Ausführen" klicken.
// Passwort: Skripteigenschaft CODE (fehlt sie, legt "einrichten" eine an und zeigt sie im Protokoll).
// Passwort weitergegeben oder verloren? Funktion "neuerZugangscode" ausführen.
//
// Blätter: Daten – alle Aufgaben; Sicherung … – Kopie jeden Montag (ausgeblendet), älter als 4 Wochen wird gelöscht

function einrichten() {
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty("CODE")) p.setProperty("CODE", neuerCode_());
  ScriptApp.getProjectTriggers().forEach(t => {
    if (/Sicherung$/.test(t.getHandlerFunction())) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("woechentlicheSicherung").timeBased().everyWeeks(1).onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(4).create();
  woechentlicheSicherung();
  console.log("Fertig eingerichtet. Zugangscode für die App: " + p.getProperty("CODE"));
}

function neuerZugangscode() {
  const code = neuerCode_();
  PropertiesService.getScriptProperties().setProperty("CODE", code);
  console.log("Neuer Zugangscode: " + code + "  (der alte gilt ab sofort nicht mehr)");
}

function woechentlicheSicherung() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const name = "Sicherung " + Utilities.formatDate(new Date(), "Europe/Vienna", "yyyy-MM-dd");
    const alt = ss.getSheetByName(name);
    if (alt) ss.deleteSheet(alt);
    daten_().copyTo(ss).setName(name).hideSheet();
    const grenze = "Sicherung " + Utilities.formatDate(new Date(Date.now() - 28 * 864e5), "Europe/Vienna", "yyyy-MM-dd");
    ss.getSheets()
      .filter(s => /^Sicherung \d{4}-\d\d-\d\d$/.test(s.getName()) && s.getName() < grenze)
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

// Zeile lesen; null, wenn sie defekt ist (kein JSON oder falsche ID)
function lesen_(r) {
  try {
    const d = JSON.parse(r[2]);
    return d && d.id === String(r[0]) ? d : null;
  } catch (err) {
    return null;
  }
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
      // neuerer Stand gewinnt, eine defekte Zeile wird immer überschrieben
      if (i !== undefined && Number(rows[i][1]) >= d.u && lesen_(rows[i])) return;
      const row = [d.id, d.u, JSON.stringify(d)];
      if (i === undefined) at[d.id] = rows.push(row) - 1; else rows[i] = row;
      changed = true;
    });
    if (changed) sh.getRange(1, 1, rows.length, 3).setNumberFormat("@").setValues(rows);
    const docs = [];
    rows.forEach((r, i) => {
      const d = lesen_(r);
      if (d) docs.push(d);
      else if (r[0] !== "" || r[2] !== "") console.warn("Defekte Zeile " + (i + 1) + " im Blatt Daten übersprungen");
    });
    return out({ ok: true, docs: docs });
  } finally {
    lock.releaseLock();
  }
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
