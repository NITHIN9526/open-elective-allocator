// Admin "Course Demand": for each course, how many students of each department chose it.
const config = require("./config");

// Returns one table for each preference number (Preference 1 is the default view).
function demandMatrix(db) {
  const departmentOf = new Map(db.students.map(student => [student.prn, student.department]));
  const codes = [...new Set([...db.departments.map(dept => dept.code), ...departmentOf.values()])].filter(Boolean);
  // Courses follow the column order, so each department's own cells line up diagonally.
  const position = code => (codes.indexOf(code) + 1) || codes.length + 1;
  const courses = [...db.courses].sort((a, b) =>
    position(a.offeredBy) - position(b.offeredBy) || a.name.localeCompare(b.name));
  const ranks = Array.from({ length: config.maxPreferences }, (_, i) => i + 1);
  const views = ranks.map(rank => {
    const chosen = new Map(courses.map(course => [course.id, new Set()]));
    db.preferences.forEach(p => {
      const wanted = p.rank === rank;
      if (wanted && departmentOf.has(p.prn)) chosen.get(p.courseId)?.add(p.prn);
    });
    const rows = courses.map(course => {
      const prns = [...chosen.get(course.id)];
      return {
        id: course.id, name: course.name, offeredBy: course.offeredBy, total: prns.length,
        counts: codes.map(code => prns.filter(prn => departmentOf.get(prn) === code).length)
      };
    });
    return {
      key: String(rank),
      label: "Preference " + rank,
      rows,
      totals: codes.map((_, i) => rows.reduce((sum, row) => sum + row.counts[i], 0)),
      total: rows.reduce((sum, row) => sum + row.total, 0)
    };
  });
  const departments = codes.map(code => ({ code, name: db.departments.find(d => d.code === code)?.name || code }));
  return { departments, views };
}

module.exports = { demandMatrix };
