// The allotment statement: one row per student with the course they were allotted.
// Columns: Roll No, PRN, Name of the Student, Department, Allotted Course (with the offering department's code).
// Only departments whose HOD has pressed "Final submit" can be downloaded.
const { buildXlsx } = require("./xlsxTable");
const { finalStatus } = require("./allotmentSummary");
const { safeCell } = require("./studentImportExport");

const COLUMNS = ["Roll No", "PRN", "Name of the Student", "Department", "Allotted Course"];
const SEATED = ["PROPOSED", "APPROVED"];
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

// Department codes that have been final-submitted, in the order the departments are listed.
function finalDepartments(db) {
  return (db.departments || []).filter(d => finalStatus(db, d.code)).map(d => d.code);
}

// Rows for the given department codes (active students only). A student without a seated course shows "Not allocated".
function statementRows(db, codes) {
  const wanted = new Set(codes);
  const order = new Map((db.departments || []).map((d, i) => [d.code, i]));
  const deptName = code => ((db.departments || []).find(d => d.code === code) || {}).name || code;
  const courses = new Map((db.courses || []).map(c => [c.id, c]));
  const allotment = new Map((db.allotments || []).filter(a => SEATED.includes(a.status)).map(a => [a.prn, a]));
  return (db.students || [])
    .filter(s => wanted.has(s.department) && s.accountStatus === "ACTIVE")
    .sort((a, b) => (order.get(a.department) ?? 99) - (order.get(b.department) ?? 99)
      || collator.compare(a.rollNo || "", b.rollNo || "") || collator.compare(a.prn, b.prn))
    .map(s => {
      const course = courses.get((allotment.get(s.prn) || {}).courseId);
      return [s.rollNo || "", s.prn, s.name, deptName(s.department), course ? course.name + " (" + course.offeredBy + ")" : "Not allocated"];
    });
}

// Sends the statement as an Excel or CSV download.
// A HOD gets Roll No, PRN, Name and Allotted Course only (no Department column).
const HOD_COLUMNS = ["Roll No", "PRN", "Name of the Student", "Allotted Course"];
const forHod = rows => rows.map(r => [r[0], r[1], r[2], r[4]]);

function sendStatement(res, rows, format, baseName, columns = COLUMNS) {
  const stamp = new Date().toISOString().slice(0, 10);
  const fileName = "allotment-statement-" + baseName + "-" + stamp + "." + format;
  res.setHeader("Content-Disposition", 'attachment; filename="' + fileName + '"');
  if (format === "csv") {
    const quote = value => '"' + safeCell(value).replace(/"/g, '""') + '"';
    res.type("text/csv; charset=utf-8");
    return res.send("\uFEFF" + [columns, ...rows].map(row => row.map(quote).join(",")).join("\r\n"));
  }
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.send(buildXlsx("Allotment", columns, rows));
}

module.exports = { COLUMNS, HOD_COLUMNS, forHod, finalDepartments, statementRows, sendStatement };
