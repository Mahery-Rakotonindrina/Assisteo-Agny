// The Malagasy review by a native speaker, as an Excel workbook: French and
// Malagasy side by side, a "Correction" column to fill in, then the
// corrections back into locales/mg.json.
//
//   node scripts/mg-review.mjs export <file.xlsx> [git-ref]   the workbook; the keys added since git-ref (by default since
//                                                             mg.json arrived) come first, the admin last
//   node scripts/mg-review.mjs import <file.xlsx> [--write]   what the corrections change (and what is refused); --write saves mg.json
//
// Each correction is checked like `mg-locale.mjs check`: placeholders and protected names kept, known keys only.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { applyCorrections, inOrderOf, texts } from "./lib/localeParts.mjs";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const FR = "locales/fr.json";
const MG = "locales/mg.json";
const KEY = "Clé (ne pas modifier)";
const FIX = "Correction";
const NOTE = "Remarque";

// Keep the end of lines of fr.json (CRLF in a Windows checkout).
const eol = readFileSync(FR, "utf8").includes("\r\n") ? "\r\n" : "\n";
const write = (file, dict) => writeFileSync(file, (JSON.stringify(dict, null, 2) + "\n").replace(/\n/g, eol));
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

const intro = (counts) => [
  "Relecture du malgache d'Assisteo Agny",
  "",
  "Merci ! Pour chaque ligne : lis le français, puis le malgache. Si le malgache ne va pas, écris la bonne version dans la colonne « Correction ».",
  "Laisse « Correction » vide quand c'est bon. Une remarque ou une question : colonne « Remarque ».",
  "Les mots entre accolades, comme {name} ou {count}, sont remplacés par l'app : garde-les tels quels, à la place qui convient dans la phrase.",
  "Le ton de l'app est simple et direct (en français, on tutoie).",
  "Les noms comme MVola, JIRAMA, WhatsApp, Lite, Premium ou Pro restent tels quels.",
  "Ne modifie pas la colonne « Clé » : elle dit à l'app où va chaque texte.",
  "",
  "Ordre conseillé : l'onglet 1 (les écrans les plus récents), puis l'onglet 2. L'onglet 3 ne concerne que l'administration : facultatif.",
  `Lignes : ${counts}.`,
];

async function exportBook(file, since) {
  const fr = read(FR);
  const mg = new Map(texts(read(MG)));
  const ref = since ?? git("log", "--diff-filter=A", "--format=%H", "--", MG).trim().split("\n").pop();
  const before = new Set(texts(JSON.parse(git("show", `${ref}:${MG}`))).map(([key]) => key));
  const rows = texts(fr).map(([key, text]) => ({ section: key.split(".")[0], key, fr: text, mg: mg.get(key) ?? "" }));
  const sheets = [
    ["1. Écrans récents", rows.filter((row) => !before.has(row.key) && row.section !== "admin")],
    ["2. Le reste de l'app", rows.filter((row) => before.has(row.key) && row.section !== "admin")],
    ["3. Admin (facultatif)", rows.filter((row) => row.section === "admin")],
  ];

  const book = new ExcelJS.Workbook();
  const first = book.addWorksheet("À lire d'abord");
  first.getColumn(1).width = 110;
  intro(sheets.map(([name, list]) => `${name} = ${list.length}`).join(" ; ")).forEach((line, index) => {
    const cell = first.getCell(index + 1, 1);
    cell.value = line;
    cell.alignment = { wrapText: true };
    if (index === 0) cell.font = { bold: true, size: 14 };
  });
  for (const [name, list] of sheets) {
    const sheet = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    sheet.columns = [
      { header: "Écran", key: "section", width: 14 },
      { header: "Français", key: "fr", width: 55 },
      { header: "Malagasy (actuel)", key: "mg", width: 55 },
      { header: FIX, key: "fix", width: 55 },
      { header: NOTE, key: "note", width: 25 },
      { header: KEY, key: "key", width: 30 },
    ];
    sheet.getRow(1).font = { bold: true };
    sheet.autoFilter = { from: "A1", to: "F1" };
    for (const row of list) sheet.addRow({ ...row, fix: "", note: "" });
    sheet.eachRow((row, index) => {
      row.alignment = { wrapText: true, vertical: "top" };
      if (index > 1) row.getCell("fix").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF8DC" } };
    });
  }
  await book.xlsx.writeFile(file);
  console.log(`${file}: ${sheets.map(([name, list]) => `${name} = ${list.length}`).join(", ")} (since ${ref.slice(0, 7)})`);
}

async function importBook(file, save) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  const corrections = [];
  const notes = [];
  book.eachSheet((sheet) => {
    // By header, so a reviewer moving a column changes nothing.
    const columns = {};
    sheet.getRow(1).eachCell((cell, column) => (columns[cell.text.trim()] = column));
    if (!columns[KEY] || !columns[FIX]) return;
    sheet.eachRow((row, index) => {
      if (index === 1) return;
      const key = row.getCell(columns[KEY]).text.trim();
      const fix = row.getCell(columns[FIX]).text.trim();
      const note = columns[NOTE] ? row.getCell(columns[NOTE]).text.trim() : "";
      if (key && fix) corrections.push([key, fix]);
      if (key && note) notes.push([key, note]);
    });
  });

  const fr = read(FR);
  const { dict, applied, refused } = applyCorrections(fr, read(MG), corrections);
  console.log(`${corrections.length} correction(s): ${applied.length} change mg.json, ${corrections.length - applied.length - refused.length} already there, ${refused.length} refused`);
  for (const [key, problem] of refused) console.log(`  refused  ${key}: ${problem}`);
  for (const [key, note] of notes) console.log(`  note     ${key}: ${note}`);
  if (save && applied.length > 0) {
    write(MG, inOrderOf(fr, dict));
    console.log(`${MG} written`);
  } else if (applied.length > 0) console.log("nothing written: add --write to save mg.json");
  if (refused.length > 0) process.exitCode = 1;
}

const [command, file, option] = process.argv.slice(2);
if (command === "export" && file) await exportBook(file, option);
else if (command === "import" && file) await importBook(file, option === "--write");
else {
  console.log("usage: node scripts/mg-review.mjs export <file.xlsx> [git-ref] | import <file.xlsx> [--write]");
  process.exitCode = 1;
}
