// Course-wise allotment counts per department. "Draft" = the student's department has not been
// final-submitted by its HOD yet (students cannot see those allotments); "Final" = it has.
// One fixed colour per department (same department, same colour on every page).
const PALETTE = ["#ef476f", "#ffd166", "#06d6a0", "#118ab2", "#073b4c", "#7b5ea7", "#f4845f", "#8d99ae", "#a3b18a", "#c9184a"];
const SEATED = ["PROPOSED", "APPROVED"];

function finalStatus(db, department) {
  return ((db.meta && db.meta.finalSubmitted) || {})[department] || null;
}

function allotmentSummary(db, onlyOfferedBy) {
  const deptOf = new Map(db.students.map(s => [s.prn, s.department]));
  const codes = [...new Set([...db.departments.map(d => d.code), ...deptOf.values()])].filter(Boolean);
  const departments = codes.map(code => {
    const done = finalStatus(db, code);
    return { code, name: (db.departments.find(d => d.code === code) || {}).name || code, final: Boolean(done), at: done ? done.at : null, color: PALETTE[codes.indexOf(code) % PALETTE.length] };
  });
  const position = code => (codes.indexOf(code) + 1) || codes.length + 1;
  const courses = db.courses.filter(c => !onlyOfferedBy || c.offeredBy === onlyOfferedBy)
    .sort((a, b) => position(a.offeredBy) - position(b.offeredBy) || a.name.localeCompare(b.name));
  const rows = courses.map(course => {
    const seated = db.allotments.filter(a => a.courseId === course.id && SEATED.includes(a.status) && deptOf.has(a.prn));
    const counts = codes.map(code => seated.filter(a => deptOf.get(a.prn) === code).length);
    const draft = counts.reduce((sum, n, i) => sum + (departments[i].final ? 0 : n), 0);
    const total = counts.reduce((sum, n) => sum + n, 0);
    return { id: course.id, name: course.name, offeredBy: course.offeredBy, capacity: course.capacity, counts, draft, final: total - draft, total, left: Math.max(0, course.capacity - total) };
  });
  const sum = pick => rows.reduce((t, r) => t + pick(r), 0);
  return {
    departments, rows,
    totals: { counts: codes.map((_, i) => sum(r => r.counts[i])), draft: sum(r => r.draft), final: sum(r => r.final), total: sum(r => r.total) }
  };
}

module.exports = { allotmentSummary, finalStatus };
